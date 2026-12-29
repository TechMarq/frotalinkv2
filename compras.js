const ADMIN_PASSWORD = "M@nu2398";

let compras = [];
let currentPage = 1;
const pageSize = 100;
let editId = null;
let config = {
    fornecedores: [],
    tiposPgto: [],
    centrosCusto: [],
    especiesNota: [],
    categorias: []
};

let isAdmin = true;
let currentTab = 'compras';
let currentSubTab = 'fornecedores';
let inventoryProducts = []; 
let vehicles = []; 
let drivers = []; 
let maintActions = []; 
let maintTypes = []; 
let charts = {
    evolucao: null,
    mix: null,
    centroCusto: null,
    topFornecedores: null,
    veiculos: null,
    pecas: null
};

// Global Supabase Client
const supabaseClient = window.supabaseClient || (window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null);
let currentCCBreakdown = { sortedCCs: [], ccMap: {}, grandTotalItems: 0 };

const COL_DEFS = {
    compras: [
        { key: 'data', label: 'Data', visible: true },
        { key: 'numeroNota', label: 'Nº Nota', visible: true },
        { key: 'especie', label: 'Espécie', visible: true },
        { key: 'fornecedor', label: 'Fornecedor', visible: true },
        { key: 'placa', label: 'Placa', visible: true },
        { key: 'itens_count', label: 'Qtd Itens', visible: true },
        { key: 'valorTotal', label: 'Valor Total', visible: true },
        { key: 'pagamento', label: 'Pagamento', visible: true },
        { key: 'centro', label: 'Centro Custo', visible: false },
        { key: 'actions', label: 'Ações', visible: true }
    ],
    generic: [
        { key: 'id', label: 'ID', visible: true },
        { key: 'nome', label: 'Nome / Descrição', visible: true },
        { key: 'actions', label: 'Ações', visible: true }
    ]
};

let currentSort = { key: 'data', dir: 'desc' };

document.addEventListener('DOMContentLoaded', async () => {
    if (typeof window.showLoader === 'function') window.showLoader();
    try {
        await loadInventoryProducts(); 
        await loadVehicles(); 
        await loadDrivers();
        await loadSuppliers(); 
        await loadMaintenanceConfigs(); 
        await loadConfigFromSupabase(); 
        
        // Initialize "month" filter by default BEFORE loading compras so only the current month is loaded & filtered
        const datePreset = document.getElementById('filterDatePreset');
        if (datePreset) {
            datePreset.value = 'month';
            handleDatePresetChange(datePreset, false);
        }

        await loadCompras(); 
        updateDropdowns();
        handleIntelligentFilter('filterDatePreset');
        
        // Force text input fields and textareas to be uppercase (database-level & visually consistent)
        document.addEventListener('input', (e) => {
            const target = e.target;
            const isTextInput = target && (
                target.tagName === 'TEXTAREA' || 
                (target.tagName === 'INPUT' && (target.type === 'text' || !target.type))
            );
            if (isTextInput) {
                const start = target.selectionStart;
                const end = target.selectionEnd;
                target.value = target.value.toUpperCase();
                target.setSelectionRange(start, end);
            }
        });
        
        document.getElementById('compraForm')?.addEventListener('submit', handleSaveCompra);
        
        // Centralized listener for immediate check of similar recent items
        const triggerCheckAllRecent = () => {
            setTimeout(() => {
                document.querySelectorAll('.item-row').forEach(row => {
                    if (window.checkSimilarRecentItem) window.checkSimilarRecentItem(row);
                });
            }, 150);
        };
        document.getElementById('compraForm')?.addEventListener('input', triggerCheckAllRecent);
        document.getElementById('compraForm')?.addEventListener('change', triggerCheckAllRecent);
        document.getElementById('compraForm')?.addEventListener('click', triggerCheckAllRecent);

        document.getElementById('compraSearch')?.addEventListener('input', renderCompras);
        document.getElementById('genericSearch')?.addEventListener('input', () => renderGenericTab(currentSubTab));
        document.getElementById('fornecedorForm')?.addEventListener('submit', handleSaveFornecedor);
        document.getElementById('custoForm')?.addEventListener('submit', handleSaveCusto);
        document.getElementById('genericForm')?.addEventListener('submit', handleSaveGeneric);
        
        // Vencimento automático para pagamento FATURADO (dia 10 do mês seguinte)
        const updateVencimentoFaturado = () => {
            const selectedPgtoId = document.getElementById('tipoPgtoId')?.value;
            const pgto = (config.tiposPgto || []).find(p => p.id == selectedPgtoId);
            if (pgto && pgto.nome && pgto.nome.toUpperCase().includes('FATURADO')) {
                const dataCompraValue = document.getElementById('dataCompra')?.value;
                if (dataCompraValue) {
                    const parts = dataCompraValue.split('-');
                    const year = parseInt(parts[0], 10);
                    const month = parseInt(parts[1], 10);
                    
                    let nextMonth = month + 1;
                    let nextYear = year;
                    if (nextMonth > 12) {
                        nextMonth = 1;
                        nextYear++;
                    }
                    
                    const monthStr = String(nextMonth).padStart(2, '0');
                    const vencInput = document.getElementById('vencimentoNota');
                    if (vencInput) vencInput.value = `${nextYear}-${monthStr}-10`;
                }
            }
        };
        document.getElementById('tipoPgtoId')?.addEventListener('change', updateVencimentoFaturado);
        document.getElementById('dataCompra')?.addEventListener('change', () => {
            updateVencimentoFaturado();
            document.querySelectorAll('.item-row').forEach(row => {
                if (window.checkSimilarRecentItem) window.checkSimilarRecentItem(row);
            });
        });
        
        // Aplicar máscaras de CPF/CNPJ e Telefone no Fornecedor
        const fDocEl = document.getElementById('fDoc');
        if (fDocEl) applyMask(fDocEl, maskCnpjCpf);
        const fTelEl = document.getElementById('fTel');
        if (fTelEl) applyMask(fTelEl, maskTelefone);
        
        if (window.lucide) lucide.createIcons();

        // Verificação proativa de duplicidade em tempo real
        const numNotaEl = document.getElementById('numNota');
        if (numNotaEl) {
            numNotaEl.addEventListener('input', () => {
                clearTimeout(window._checkDupTimeout);
                window._checkDupTimeout = setTimeout(() => {
                    if (typeof window.checkDuplicateNota === 'function') window.checkDuplicateNota();
                }, 300);
            });
            numNotaEl.addEventListener('blur', () => {
                if (typeof window.checkDuplicateNota === 'function') window.checkDuplicateNota();
            });
            numNotaEl.addEventListener('change', () => {
                if (typeof window.checkDuplicateNota === 'function') window.checkDuplicateNota();
            });
        }

        // Atalhos de Teclado Globais
        window.addEventListener('keydown', (e) => {
            // F2: Lançar Compra
            if (e.key === 'F2') {
                e.preventDefault();
                const modal = document.getElementById('compraModal');
                if (modal && !modal.classList.contains('active')) {
                    openCompraModal();
                }
                return;
            }

            const activeModal = document.querySelector('.modal-overlay.active');
            if (!activeModal) return;

            // F4: Adicionar Novo Item na nota de compra (apenas quando compraModal for o único modal ativo)
            if (e.key === 'F4' && !e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
                const activeModals = Array.from(document.querySelectorAll('.modal-overlay.active'));
                if (activeModals.length === 1 && activeModals[0].id === 'compraModal') {
                    e.preventDefault();
                    addItemRow({}, true);
                    return;
                }
            }

            // ESC: Sair/Fechar
            if (e.key === 'Escape') {
                // Se o modal de detalhes do produto do estoque estiver aberto, fecha apenas ele
                if (document.getElementById('compraStockProductModal')?.classList.contains('active')) {
                    e.preventDefault();
                    if (typeof window.closeStockProductDetailsFromCompra === 'function') window.closeStockProductDetailsFromCompra();
                    return;
                }
                // Se o modal de alerta de O.S. não vinculada estiver aberto, volta para editar
                if (document.getElementById('compraOsUnlinkedAlertModal')?.classList.contains('active')) {
                    e.preventDefault();
                    if (typeof window.backToEditFromOsUnlinkedAlert === 'function') window.backToEditFromOsUnlinkedAlert();
                    return;
                }
                // Se o modal de confirmação de substituição pela O.S. estiver aberto, cancela apenas ele
                if (document.getElementById('compraOsReplaceConfirmModal')?.classList.contains('active')) {
                    e.preventDefault();
                    if (typeof window.cancelCompraOsReplaceConfirm === 'function') window.cancelCompraOsReplaceConfirm();
                    return;
                }

                // Se for o modal de visualizar (leitura), fecha sempre
                if (activeModal.id === 'viewCompraModal') {
                    closeViewModal();
                    return;
                }

                // Para modais de formulário, só fecha se estiver vazio
                const form = activeModal.querySelector('form');
                let hasData = false;
                if (form) {
                    const inputs = form.querySelectorAll('input:not([type="hidden"]), select, textarea');
                    inputs.forEach(i => {
                        if (i.value && i.value !== i.defaultValue && i.type !== 'radio' && i.type !== 'checkbox') hasData = true;
                        if ((i.type === 'radio' || i.type === 'checkbox') && i.checked !== i.defaultChecked) hasData = true;
                    });
                    
                    // Especial para Itens da Nota
                    if (activeModal.id === 'compraModal') {
                        const rows = document.querySelectorAll('.item-row');
                        if (rows.length > 1) hasData = true; // Mais de um item já é dado
                        const firstRow = rows[0];
                        if (firstRow) {
                            const q = firstRow.querySelector('.item-qtd')?.value;
                            const u = firstRow.querySelector('.item-unit')?.value;
                            if ((q && q > 0) || (u && u > 0)) hasData = true;
                        }
                    }
                }

                if (!hasData || confirm("Há dados preenchidos no formulário. Tem certeza de que deseja sair e perder as alterações não salvas?")) {
                    if (activeModal.id === 'compraModal') closeCompraModal();
                    else if (activeModal.id === 'fornecedorModal') closeFornecedorModal();
                    else if (activeModal.id === 'custoModal') closeCustoModal();
                    else if (activeModal.id === 'genericModal') closeGenericModal();
                    else if (activeModal.id === 'compraHistoryModal') closeCompraHistoryModal();
                }
            }

            // CTRL + ENTER: Salvar (ignora se o modal de confirmação PIN ou de alerta/substituição de O.S. estiver aberto)
            if (e.key === 'Enter' && e.ctrlKey) {
                if (document.getElementById('compraOsUnlinkedAlertModal')?.classList.contains('active')) {
                    e.preventDefault();
                    return;
                }
                if (document.getElementById('compraOsReplaceConfirmModal')?.classList.contains('active')) {
                    e.preventDefault();
                    return;
                }
                if (document.getElementById('pinModal')?.classList.contains('active')) {
                    e.preventDefault();
                    if (typeof window.confirmPin === 'function') window.confirmPin();
                    return;
                }
                const saveBtn = activeModal.querySelector('.btn-save');
                if (saveBtn && !saveBtn.disabled && activeModal.id !== 'viewCompraModal') {
                    e.preventDefault();
                    saveBtn.click();
                }
            } else if (e.key === 'Enter') {
                // Impedir envio do formulário com Enter simples, permitindo apenas se autocomplete estiver aberto para seleção
                const isAutocompleteOpen = document.querySelector('.autocomplete-results[style*="block"]');
                if (!isAutocompleteOpen) {
                    e.preventDefault();
                }
            }
        });

        // Verificar parâmetros de URL (ex: redirecionamento a partir do Estoque ou Frota)
        const urlParams = new URLSearchParams(window.location.search);
        const editIdParam = urlParams.get('editId');
        const viewIdParam = urlParams.get('viewId');
        const placaParam = (urlParams.get('placa') || '').trim().toUpperCase();
        if (editIdParam) {
            setTimeout(() => {
                if (typeof openCompraModal === 'function') openCompraModal(editIdParam);
            }, 300);
        } else if (viewIdParam) {
            setTimeout(() => {
                if (typeof openViewModal === 'function') openViewModal(viewIdParam);
            }, 300);
        } else if (placaParam) {
            const matchedVeh = (vehicles || []).find(v => (v.placa || '').trim().toUpperCase() === placaParam);
            const filterPlacaEl = document.getElementById('filterPlaca');
            const hasOptionInSelect = Boolean(
                matchedVeh && filterPlacaEl && Array.from(filterPlacaEl.options).some(opt => String(opt.value) === String(matchedVeh.id))
            );
            if (hasOptionInSelect) {
                filterPlacaEl.value = String(matchedVeh.id);
                if (typeof handleIntelligentFilter === 'function') {
                    handleIntelligentFilter('filterPlaca');
                } else if (typeof renderCompras === 'function') {
                    renderCompras();
                }
            } else {
                const searchEl = document.getElementById('compraSearch');
                const clearBtn = document.getElementById('clearSearchBtn');
                if (searchEl) searchEl.value = placaParam;
                if (clearBtn) clearBtn.style.display = 'block';
                if (typeof renderCompras === 'function') renderCompras();
            }
        }
    } catch (initErr) {
        console.error("❌ Erro durante a inicialização do módulo de compras:", initErr);
    } finally {
        if (typeof window.hideLoader === 'function') window.hideLoader();
    }
});


async function loadInventoryProducts() {
    console.log("📦 Carregando produtos do estoque...");
    if (supabaseClient) {
        try {
            const { data, error } = await supabaseClient.from('estoque').select('*').order('nome');
            if (error) throw error;
            if (data) {
                inventoryProducts = data;
                console.log(`✅ ${data.length} produtos carregados do Supabase.`);
                return;
            }
        } catch (e) { 
            console.error("❌ Erro ao buscar estoque no Supabase:", e); 
        }
    }
}

window.refreshInventoryProducts = async (btn) => {
    const icon = btn.querySelector('i');
    if (icon) icon.classList.add('spin-animation');
    btn.disabled = true;
    
    await loadInventoryProducts();
    
    setTimeout(() => {
        if (icon) icon.classList.remove('spin-animation');
        btn.disabled = false;
        alert('Lista de produtos atualizada!');
        if (isCompraModalOpen()) {
            const target = btn?.closest('.item-row')?.querySelector('.item-produto-search') || window._compraReturnFocusEl;
            restoreFocusInsideCompraModal(target);
        }
    }, 500);
};

async function loadVehicles() {
    if (window.supabase) {
        try {
            const { data, error } = await supabaseClient.from('veiculos').select('id, placa').order('placa').limit(2000);
            if (!error && data) {
                vehicles = data;
                console.log(`✅ ${data.length} veículos carregados do Supabase.`);
                return;
            }
        } catch (e) { console.error("Error loading vehicles:", e); }
    }
}

async function loadDrivers() {
    if (window.supabase) {
        try {
            const { data, error } = await supabaseClient.from('motoristas').select('id, nome_completo').order('nome_completo');
            const { data: clients, error: clientErr } = await supabaseClient.from('estoque_clientes').select('id, nome').order('nome');
            
            let allPeople = [];
            if (!error && data) {
                allPeople = [...data];
            }
            if (!clientErr && clients) {
                const formattedClients = clients.map(c => ({ id: c.id, nome_completo: c.nome }));
                allPeople = [...allPeople, ...formattedClients];
            }
            
            if (allPeople.length > 0) {
                allPeople.sort((a, b) => (a.nome_completo || '').localeCompare(b.nome_completo || ''));
                drivers = allPeople;
                console.log(`✅ ${allPeople.length} pessoas carregadas (motoristas + clientes).`);
            }
        } catch (e) { console.error("Error loading drivers/clients:", e); }
    }
}

async function loadSuppliers() {
    if (supabaseClient) {
        try {
            const { data, error } = await supabaseClient.from('fornecedores').select('*').order('nome');
            if (!error && data && data.length > 0) {
                // Merge with local config or prioritize Supabase
                // For now, let's update the config.fornecedores with Supabase data
                // but keep local ones that might not be in Supabase yet
                const supabaseIds = new Set(data.map(f => f.id));
                const localOnly = config.fornecedores.filter(f => !supabaseIds.has(f.id));
                config.fornecedores = [...data, ...localOnly];
                console.log(`✅ ${data.length} fornecedores carregados do Supabase.`);
                updateDropdowns();
            }
        } catch (e) { console.error("Error loading suppliers:", e); }
    }
}

async function loadMaintenanceConfigs() {
    if (supabaseClient) {
        try {
            const { data: a } = await supabaseClient.from('manutencao_acoes').select('*').order('descricao');
            const { data: t } = await supabaseClient.from('manutencao_tipos').select('*').order('descricao');
            const { data: sv } = await supabaseClient.from('manutencao_servicos').select('id, descricao').order('descricao');
            maintActions = a || [];
            maintTypes = t || [];
            window.manutencaoServicos = sv || [];
            console.log(`✅ ${maintActions.length} ações, ${maintTypes.length} tipos e ${window.manutencaoServicos.length} serviços de manutenção carregados.`);
        } catch (e) { console.error("Error loading maintenance configs:", e); }
    }
}

async function loadConfigFromSupabase() {
    const client = window.authClient || supabaseClient;
    if (!client) return;
    try {
        console.log("⚙️ Sincronizando configurações com o banco...");
        const { data: forns } = await client.from('fornecedores').select('*').order('nome');
        const { data: pgtos } = await client.from('formas_pagamento').select('*').order('nome');
        const { data: custos } = await client.from('centros_custo').select('*').order('codigo');
        const { data: esps } = await client.from('especies_nota').select('*').order('nome');
        const { data: cats, error: catsErr } = await client.from('fin_plano_contas').select('*').order('codigo');

        if (catsErr) {
            console.error("❌ Erro ao buscar fin_plano_contas:", catsErr);
        } else {
            console.log(`✅ ${cats ? cats.length : 0} categorias de despesas carregadas do Plano de Contas.`);
        }

        if (forns) config.fornecedores = forns;
        if (pgtos) config.tiposPgto = pgtos;
        if (custos) {
            config.centrosCusto = custos.map(c => ({
                id: c.id,
                nome: c.nome,
                cod: c.codigo,
                parentId: c.parent_id
            }));
        }
        if (esps) config.especiesNota = esps;
        if (cats) config.categorias = cats;
        
        console.log("⚙️ Configurações sincronizadas com Supabase.");
    } catch (err) {
        console.error("❌ Erro ao carregar configs do Supabase:", err);
    }
}

// Helper para carregar registros filhos (itens, adicionais, parcelas) em lotes
// contornando o limite de 1.000 registros do Supabase/PostgREST e restrições de URL
async function fetchChildrenForCompras(client, table, compraIds) {
    if (!compraIds || compraIds.length === 0) return [];
    
    if (compraIds.length <= 100) {
        let all = [];
        let from = 0;
        const step = 1000;
        let finished = false;
        while (!finished) {
            const { data, error } = await client
                .from(table)
                .select('*')
                .in('compra_id', compraIds)
                .range(from, from + step - 1);
            if (error) {
                console.error(`Erro ao buscar ${table}:`, error);
                break;
            }
            if (!data || data.length === 0) break;
            all = all.concat(data);
            if (data.length < step) finished = true;
            else from += step;
        }
        return all;
    }

    // Se houver mais de 100 compras (ex: Todos os Períodos), particiona em blocos de 100 IDs
    // para evitar estourar o tamanho da URL e contornar a trava de 1.000 do PostgREST
    let all = [];
    const chunkSize = 100;
    for (let i = 0; i < compraIds.length; i += chunkSize) {
        const slice = compraIds.slice(i, i + chunkSize);
        let from = 0;
        const step = 1000;
        let finished = false;
        while (!finished) {
            const { data, error } = await client
                .from(table)
                .select('*')
                .in('compra_id', slice)
                .range(from, from + step - 1);
            if (error) {
                console.error(`Erro ao buscar bloco de ${table}:`, error);
                break;
            }
            if (!data || data.length === 0) break;
            all = all.concat(data);
            if (data.length < step) finished = true;
            else from += step;
        }
    }
    return all;
}

async function loadCompras(startDate, endDate) {
    const client = window.authClient || supabaseClient;
    if (!client) return;
    console.log("📡 Carregando compras do Supabase...");
    
    try {
        const startInput = document.getElementById('filterDateStart');
        const endInput = document.getElementById('filterDateEnd');
        const sDate = startDate !== undefined ? startDate : (startInput ? startInput.value : '');
        const eDate = endDate !== undefined ? endDate : (endInput ? endInput.value : '');

        let query = client.from('compras').select('*').order('data_emissao', { ascending: false });

        if (sDate) {
            query = query.gte('data_emissao', sDate);
        }
        if (eDate) {
            query = query.lte('data_emissao', eDate);
        }

        query = query.limit(2000);

        let { data: cloudCompras, error: cErr } = await query;
        if (cErr) throw cErr;

        // 2. Fetch children only for retrieved compras to minimize payload & DB load
        const compraIds = (cloudCompras || []).map(c => c.id);
        let cloudItens = [], cloudAdds = [], cloudParcs = [];

        if (compraIds.length > 0) {
            const [itensRes, addsRes, parcsRes] = await Promise.all([
                fetchChildrenForCompras(client, 'compra_itens', compraIds),
                fetchChildrenForCompras(client, 'compra_adicionais', compraIds),
                fetchChildrenForCompras(client, 'compra_parcelas', compraIds)
            ]);
            cloudItens = itensRes || [];
            cloudAdds = addsRes || [];
            cloudParcs = parcsRes || [];
        }

        // 3. Map to internal format
        const mappedCompras = (cloudCompras || []).map(c => {
            return {
                ...c,
                data: toStandardYYYYMMDD(c.data_emissao),
                numeroNota: c.numero_nota,
                especieId: c.especie_id,
                fornecedorId: c.fornecedor_id,
                formaPgtoId: c.forma_pagamento_id,
                categoriaId: c.categoria_id,
                vencimento: toStandardYYYYMMDD(c.data_vencimento),
                valorTotal: parseFloat(c.valor_total),
                qtdParcelas: c.qtd_parcelas,
                financeiro: c.financeiro_parcelado,
                integradoFinanceiro: c.integrado_financeiro,
                dataIntegracao: c.data_integracao,
                parentFaturamentoId: c.parent_faturamento_id,
                consolidadoVales: c.consolidado_vales || false,
                itens: (cloudItens || []).filter(it => it.compra_id === c.id).map(it => ({
                    id: it.id,
                    tipo: it.tipo,
                    produto: it.produto,
                    marca: it.marca,
                    quantidade: parseFloat(it.quantidade),
                    valorUnitario: parseFloat(it.valor_unitario),
                    // Recupera valor_venda do cadastro do produto em estoque (não é armazenado em compra_itens)
                    valorVenda: (() => {
                        if (!it.produto_id) return 0;
                        const prod = inventoryProducts.find(p => p.id === it.produto_id);
                        return prod ? (parseFloat(prod.valor_venda) || 0) : 0;
                    })(),
                    estoque: it.estoque,
                    veiculoId: it.vinculo_veiculo_id,
                    pessoa: it.vinculo_pessoa,
                    produtoId: it.produto_id,
                    centroCustoId: it.centro_custo_id,
                    observacao: it.observacao || '',
                    // Maintenance Fields
                    maintControl: it.maint_control || false,
                    maintTipoId: it.maint_tipo_id || '',
                    maintAcaoId: it.maint_acao_id || '',
                    maintKm: it.maint_km || '',
                    maintControle: it.maint_controle || 'NENHUMA',
                    maintIntervaloKm: it.maint_intervalo_km || '',
                    maintIntervaloMeses: it.maint_intervalo_meses || '',
                    maintGarantia: it.maint_garantia || false,
                    maintMesesGarantia: it.maint_meses_garantia || ''
                })),
                adicionais: (cloudAdds || []).filter(ad => ad.compra_id === c.id && parseFloat(ad.valor) >= 0 && !String(ad.descricao || '').startsWith('[DESCONTO]')).map(ad => ({
                    descricao: ad.descricao,
                    valor: parseFloat(ad.valor)
                })),
                descontos: (cloudAdds || []).filter(ad => ad.compra_id === c.id && (parseFloat(ad.valor) < 0 || String(ad.descricao || '').startsWith('[DESCONTO]'))).map(d => ({
                    descricao: (d.descricao || '').replace(/^\[DESCONTO\]\s*/, ''),
                    valor: Math.abs(parseFloat(d.valor))
                })),
                parcelasData: (() => {
                    const parcs = (cloudParcs || []).filter(p => p.compra_id === c.id).map(p => ({
                        data: p.data_vencimento,
                        valor: parseFloat(p.valor)
                    }));
                    if (parcs.length === 0 && c.financeiro_parcelado && c.qtd_parcelas > 1) {
                        console.log(`🔌 [Recovery] Gerando parcelas em memória para compra ${c.id} (${c.qtd_parcelas}x)`);
                        const qty = c.qtd_parcelas;
                        const baseVal = Number((parseFloat(c.valor_total) / qty).toFixed(2));
                        let diff = parseFloat(c.valor_total) - (baseVal * qty);
                        
                        const dateOrigin = new Date(c.data_emissao + 'T12:00:00');
                        const generated = [];
                        for (let i = 1; i <= qty; i++) {
                            const dueDate = new Date(dateOrigin);
                            dueDate.setMonth(dueDate.getMonth() + i);
                            const val = (i === qty) ? Number((baseVal + diff).toFixed(2)) : baseVal;
                            generated.push({
                                data: dueDate.toISOString().split('T')[0],
                                valor: val
                            });
                        }
                        return generated;
                    }
                    return parcs;
                })(),
                observacoes: c.observacoes
            };
        });

        // 4. RECOVERY LOGIC: Check for "orphaned" maintenance records that have a Purchase ID
        try {
            const { data: maintItems, error: mErr } = await client
                .from('manutencao_itens')
                .select('*, manutencoes(*)')
                .filter('descricao', 'ilike', '%[ID:%');
            
            if (mErr) console.warn("⚠️ Erro ao buscar manutenções para recuperação:", mErr);

            if (maintItems && maintItems.length > 0) {
                const purchaseIdsInCloud = new Set(mappedCompras.map(c => c.id));
                const purchaseIdsInLocal = new Set(compras.map(c => c.id));
                
                // Extrai candidatos a órfãos
                const candidateItems = [];
                maintItems.forEach(mi => {
                    const match = mi.descricao.match(/\[ID:([^\]]+)\]/);
                    if (match) {
                        const pId = match[1];
                        if (!purchaseIdsInCloud.has(pId) && !purchaseIdsInLocal.has(pId)) {
                            candidateItems.push({ mi, pId });
                        }
                    }
                });

                if (candidateItems.length > 0) {
                    // Verifica no banco se as compras realmente não existem (evita criar #RECUPERADA para compras reais)
                    const uniquePIds = [...new Set(candidateItems.map(c => c.pId))];
                    const { data: dbExistingPurchases } = await client
                        .from('compras')
                        .select('id')
                        .in('id', uniquePIds);

                    const existingInDbSet = new Set((dbExistingPurchases || []).map(p => p.id));

                    candidateItems.forEach(({ mi, pId }) => {
                        // Se a compra existe no banco de dados, NÃO criamos nota fictícia
                        if (existingInDbSet.has(pId)) return;
                        if (purchaseIdsInCloud.has(pId)) return;

                        const m = Array.isArray(mi.manutencoes) ? mi.manutencoes[0] : mi.manutencoes;
                        if (m) {
                            // Se a consulta possui filtro de data, respeita a data da manutenção
                            if (sDate && m.data < sDate) return;
                            if (eDate && m.data > eDate) return;

                            mappedCompras.push({
                                id: pId,
                                data: m.data,
                                numeroNota: 'RECUPERADA',
                                fornecedorId: m.oficina_id || m.fornecedor_id,
                                valorTotal: parseFloat(mi.valor_servicos || 0) + parseFloat(mi.valor_pecas || 0),
                                itens: [{
                                    produto: mi.descricao.replace(/\[ID:[^\]]+\]/, '').trim(),
                                    quantidade: 1,
                                    valorUnitario: parseFloat(mi.valor_servicos || 0) + parseFloat(mi.valor_pecas || 0),
                                    tipo: 'servico'
                                }],
                                recuperada: true
                            });
                            purchaseIdsInCloud.add(pId);
                        }
                    });
                }
            }
        } catch (recErr) {
            console.warn("⚠️ Aviso na rotina de recuperação de manutenções:", recErr);
        }

        // 5. Update local state
        compras = mappedCompras;
        console.log(`✅ ${mappedCompras.length} compras carregadas do Supabase.`);
    } catch (err) {
        console.error("❌ Erro ao carregar compras do Supabase:", err);
    }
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

// --- Modal Fornecedor ---

window.openFornecedorModal = (id = null) => {
    const modal = document.getElementById('fornecedorModal');
    const form = document.getElementById('fornecedorForm');
    modal.classList.add('active');
    form.reset();
    document.getElementById('editFornecedorId').value = '';

    const fPlanoHidden = document.getElementById('fPlanoId');
    const fPlanoSearch = document.getElementById('fPlanoSearch');
    if (fPlanoHidden) fPlanoHidden.value = '';
    if (fPlanoSearch) fPlanoSearch.value = '';

    if (id) {
        const f = config.fornecedores.find(x => x.id == id);
        if (f) {
            document.getElementById('editFornecedorId').value = f.id;
            document.getElementById('fNome').value = f.nome || '';
            document.getElementById('fNomeFantasia').value = f.nome_fantasia || '';
            document.getElementById('fDoc').value = maskCnpjCpf(f.cnpj || f.doc || f.cnpj_cpf || '');
            document.getElementById('fIE').value = f.ie || '';
            document.getElementById('fRua').value = f.rua || f.endereco || '';
            document.getElementById('fCidade').value = f.cidade || '';
            document.getElementById('fTel').value = maskTelefone(f.tel || f.contato || '');
            document.getElementById('fEmail').value = f.email || '';

            if (fPlanoHidden && fPlanoSearch) {
                fPlanoHidden.value = f.plano_contas_id || '';
                if (f.plano_contas_id && config.categorias) {
                    const cat = config.categorias.find(c => c.id === f.plano_contas_id);
                    fPlanoSearch.value = cat ? ((cat.codigo ? `${cat.codigo} - ` : '') + cat.nome) : '';
                }
            }
        }
    }
    if (window.lucide) lucide.createIcons();
};

function isCompraModalOpen() {
    return !!document.getElementById('compraModal')?.classList.contains('active');
}

function restoreFocusInsideCompraModal(preferredEl = null) {
    if (!isCompraModalOpen()) return;
    const modal = document.getElementById('compraModal');
    const el = preferredEl && modal.contains(preferredEl) && preferredEl.offsetParent !== null
        ? preferredEl
        : (window._compraReturnFocusEl && modal.contains(window._compraReturnFocusEl) && window._compraReturnFocusEl.offsetParent !== null
            ? window._compraReturnFocusEl
            : null);
    if (el && typeof el.focus === 'function') {
        setTimeout(() => {
            try { el.focus(); } catch (_) {}
        }, 40);
    }
}

window.restoreFocusAfterGenericModal = () => {
    const preferred = window._pendingServicoRow
        ? (window._pendingServicoRow.querySelector('.item-servico-desc') || window._pendingServicoRow.querySelector('.item-qtd'))
        : window._compraReturnFocusEl;
    restoreFocusInsideCompraModal(preferred);
};

function isMissingObservacaoColError(err) {
    const code = String(err?.code || '').toUpperCase();
    const msg = String(err?.message || err?.details || '').toLowerCase();
    return (code === '42703' || code === 'PGRST204' || msg.includes('column')) && msg.includes('observacao');
}

window.closeFornecedorModal = () => {
    document.getElementById('fornecedorModal').classList.remove('active');
    if (isCompraModalOpen()) {
        restoreFocusInsideCompraModal(document.getElementById('fornecedorSearch') || window._compraReturnFocusEl);
    }
};

// Autocomplete de Plano de Contas no modal do Fornecedor em Compras
window.handleFPlanoSearch = (el) => {
    currentAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    const hiddenId = document.getElementById('fPlanoId');
    
    if (el.value.trim() === '') {
        if (hiddenId) hiddenId.value = '';
    }

    let matches = [];
    if (query.length === 0) {
        matches = (config.categorias || []).slice(0, 200);
        matches.sort((a, b) => {
            const aCod = a.codigo || '';
            const bCod = b.codigo || '';
            return aCod.localeCompare(bCod, undefined, { numeric: true, sensitivity: 'base' });
        });
    } else {
        const directMatches = (config.categorias || []).filter(c => {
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
                    const parentCat = (config.categorias || []).find(cat => cat.codigo === parentCode);
                    if (parentCat) matchedIds.add(parentCat.id);
                }
            }
            if (dm.codigo) {
                (config.categorias || []).forEach(cat => {
                    if (cat.codigo && cat.codigo.startsWith(dm.codigo + '.')) {
                        matchedIds.add(cat.id);
                    }
                });
            }
        });

        matches = (config.categorias || []).filter(c => matchedIds.has(c.id));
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
            const isParent = (config.categorias || []).some(cat => cat.parent_id === c.id || (cat.codigo && c.codigo && cat.codigo.startsWith(c.codigo + '.')));
            
            if (isParent) {
                return `
                    <div class="autocomplete-item" style="opacity: 0.6; cursor: not-allowed; background: rgba(255,255,255,0.02); font-weight: bold; border-left: 3px solid rgba(255,255,255,0.1); ${indentStyle}" onclick="event.stopPropagation();">
                        <span class="prod-name" style="color: var(--text-muted);">${label} (Grupo)</span>
                    </div>
                `;
            } else {
                return `
                    <div class="autocomplete-item" style="${indentStyle}" onclick="selectFPlano('${c.id}', '${label.replace(/'/g, "\\'")}', this)">
                        <span class="prod-name">${label}</span>
                    </div>
                `;
            }
        }).join('');
    }
    
    positionDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectFPlano = (id, label, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = document.getElementById('fPlanoSearch');
    const hiddenId = document.getElementById('fPlanoId');
    const resultsDiv = wrapper ? wrapper.querySelector('.autocomplete-results') : null;

    if (searchInput) searchInput.value = label;
    if (hiddenId) hiddenId.value = id;
    if (resultsDiv) {
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML = '';
    }
};

window.clearFPlano = () => {
    const searchInput = document.getElementById('fPlanoSearch');
    const hiddenId = document.getElementById('fPlanoId');
    if (searchInput) searchInput.value = '';
    if (hiddenId) hiddenId.value = '';
};

async function handleSaveFornecedor(e) {
    e.preventDefault();
    const id = document.getElementById('editFornecedorId').value;
    const isEditing = !!id;
    if (!canDo('compras_cadastros', isEditing ? 'edit' : 'add')) {
        alert(`Você não tem permissão para ${isEditing ? 'editar' : 'cadastrar'} fornecedores.`);
        return;
    }
    let fPlanoVal = document.getElementById('fPlanoId')?.value || null;
    const fPlanoSearch = (document.getElementById('fPlanoSearch')?.value || '').trim();

    // Auto-resolução do Plano de Contas caso o usuário tenha digitado sem clicar explicitamente no item
    if (!fPlanoVal && fPlanoSearch && config.categorias) {
        const queryNorm = fPlanoSearch.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        const matched = (config.categorias || []).find(c => {
            const labelNorm = `${c.codigo || ''} - ${c.nome || ''}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
            const nomeNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
            const cod = (c.codigo || '').toLowerCase().trim();
            return labelNorm === queryNorm || nomeNorm === queryNorm || (cod && (cod === queryNorm || queryNorm.startsWith(cod))) || labelNorm.includes(queryNorm) || nomeNorm.includes(queryNorm);
        });
        if (matched) {
            fPlanoVal = matched.id;
            const hiddenId = document.getElementById('fPlanoId');
            if (hiddenId) hiddenId.value = matched.id;
        }
    }

    if (!fPlanoSearch) {
        fPlanoVal = null;
    } else if (!fPlanoVal && id) {
        // Se estiver editando e o texto não foi apagado, preserva o plano_contas_id anterior para evitar desvinculação acidental
        const currentF = (config.fornecedores || []).find(x => x.id == id);
        if (currentF && currentF.plano_contas_id) {
            fPlanoVal = currentF.plano_contas_id;
        }
    }

    const data = {
        nome: document.getElementById('fNome').value,
        nome_fantasia: document.getElementById('fNomeFantasia').value,
        cnpj_cpf: document.getElementById('fDoc').value,
        endereco: document.getElementById('fRua').value,
        cidade: document.getElementById('fCidade').value,
        contato: document.getElementById('fTel').value,
        email: document.getElementById('fEmail').value,
        plano_contas_id: fPlanoVal || null
    };

    if (supabaseClient) {
        try {
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
            const { data: saved, error } = (id && isUuid) 
                ? await supabaseClient.from('fornecedores').update(data).eq('id', id).select().single()
                : await supabaseClient.from('fornecedores').insert([data]).select().single();

            if (error) throw error;
            
            if (id && isUuid) {
                const idx = config.fornecedores.findIndex(x => x.id == id);
                if (idx !== -1) config.fornecedores[idx] = saved;
            } else {
                config.fornecedores.push(saved);
                const searchInput = document.getElementById('fornecedorSearch');
                const hiddenInput = document.getElementById('fornecedorId');
                if (searchInput && hiddenInput) {
                    searchInput.value = saved.nome;
                    hiddenInput.value = saved.id;
                    if (window.checkDuplicateNota) window.checkDuplicateNota();
                }
            }
            alert('Fornecedor salvo com sucesso!');
        } catch (err) {
            console.error("Erro ao salvar no Supabase:", err);
            alert("Erro ao salvar: " + err.message);
            return;
        }
    }
    
    updateDropdowns();
    document.getElementById('fornecedorModal').classList.remove('active');
    if (isCompraModalOpen()) {
        const nextFocus = (id && isUuid)
            ? (document.getElementById('fornecedorSearch') || window._compraReturnFocusEl)
            : (document.getElementById('categoriaSearch') || document.getElementById('fornecedorSearch'));
        restoreFocusInsideCompraModal(nextFocus);
    }
    if (currentSubTab === 'fornecedores') renderGenericTab('fornecedores');
}

// --- Modal Custo ---
window.openCustoModal = (id = null) => {
    const modal = document.getElementById('custoModal');
    const form = document.getElementById('custoForm');
    modal.classList.add('active');
    form.reset();
    document.getElementById('editCustoId').value = '';
    
    const selectPai = document.getElementById('cCustoPai');
    const mainCCTypes = config.centrosCusto.filter(c => !c.parentId);
    selectPai.innerHTML = '<option value="">Selecione o Centro Principal...</option>' + 
        mainCCTypes.map(c => `<option value="${c.id}">${c.cod} - ${c.nome}</option>`).join('');

    if (id) {
        const c = config.centrosCusto.find(x => x.id == id);
        if (c) {
            document.getElementById('editCustoId').value = c.id;
            document.getElementById('cCustoNome').value = c.nome || '';
            const t = c.parentId ? 'sub' : 'main';
            document.querySelector(`input[name="custoTipo"][value="${t}"]`).checked = true;
            if(t === 'sub') {
                selectPai.value = c.parentId;
            }
        }
    } else {
        document.querySelector(`input[name="custoTipo"][value="main"]`).checked = true;
    }
    
    handleCustoTypeChange();
};

window.closeCustoModal = () => {
    document.getElementById('custoModal').classList.remove('active');
    if (isCompraModalOpen()) {
        const target = window._pendingCustoRow?.querySelector('.item-cc') || window._compraReturnFocusEl;
        restoreFocusInsideCompraModal(target);
    }
};

window.handleCustoTypeChange = () => {
    const isSub = document.querySelector('input[name="custoTipo"]:checked').value === 'sub';
    document.getElementById('groupCustoPai').style.display = isSub ? 'flex' : 'none';
    generateCustoCode();
};

window.generateCustoCode = () => {
    const isSub = document.querySelector('input[name="custoTipo"]:checked').value === 'sub';
    const idEdit = document.getElementById('editCustoId').value;
    
    if(idEdit) {
        const c = config.centrosCusto.find(x => x.id == idEdit);
        if(c && c.cod) {
            document.getElementById('cCustoCodigo').value = c.cod;
            return;
        }
    }

    if (!isSub) {
        let maxMain = 0;
        config.centrosCusto.forEach(c => {
            if(!c.parentId && c.cod) {
                const n = parseInt(c.cod, 10);
                if(!isNaN(n) && n > maxMain) maxMain = n;
            }
        });
        const next = (maxMain + 1).toString().padStart(2, '0');
        document.getElementById('cCustoCodigo').value = next;
    } else {
        const paiId = document.getElementById('cCustoPai').value;
        if(!paiId) {
            document.getElementById('cCustoCodigo').value = '';
            return;
        }
        const pai = config.centrosCusto.find(c => c.id == paiId);
        if(!pai) return;
        
        let maxSub = 0;
        config.centrosCusto.forEach(c => {
            if(c.parentId === paiId && c.cod) {
                const parts = c.cod.split('.');
                if(parts.length > 1) {
                    const n = parseInt(parts[1], 10);
                    if(!isNaN(n) && n > maxSub) maxSub = n;
                }
            }
        });
        const nextSub = (maxSub + 1).toString().padStart(4, '0');
        document.getElementById('cCustoCodigo').value = pai.cod + '.' + nextSub;
    }
};

async function handleSaveCusto(e) {
    e.preventDefault();
    const id = document.getElementById('editCustoId').value;
    const isEditing = !!id;
    if (!canDo('compras_cadastros', isEditing ? 'edit' : 'add')) {
        alert(`Você não tem permissão para ${isEditing ? 'editar' : 'cadastrar'} centros de custo.`);
        return;
    }
    const isSub = document.querySelector('input[name="custoTipo"]:checked').value === 'sub';
    const paiId = document.getElementById('cCustoPai').value;
    
    if (isSub && !paiId) {
        alert("Selecione o Centro de Custo Principal.");
        return;
    }

    const data = {
        codigo: document.getElementById('cCustoCodigo').value,
        nome: document.getElementById('cCustoNome').value,
        parent_id: isSub ? (paiId || null) : null
    };

    if (supabaseClient) {
        try {
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
            const { data: saved, error } = (id && isUuid)
                ? await supabaseClient.from('centros_custo').update(data).eq('id', id).select().single()
                : await supabaseClient.from('centros_custo').insert([data]).select().single();

            if (error) throw error;

            if (id && isUuid) {
                const idx = config.centrosCusto.findIndex(x => x.id == id);
                if (idx !== -1) {
                    config.centrosCusto[idx] = { ...saved, cod: saved.codigo, parentId: saved.parent_id };
                }
            } else {
                config.centrosCusto.push({ ...saved, cod: saved.codigo, parentId: saved.parent_id });
            }
            window._lastSavedCustoId = saved?.id || null;
            alert('Centro de Custo salvo com sucesso!');
        } catch (err) {
            console.error("Erro ao salvar no Supabase:", err);
            alert("Erro ao salvar: " + err.message);
            return;
        }
    }
    
    config.centrosCusto.sort((a,b) => (a.cod || '').localeCompare(b.cod || ''));

    const pendingCustoRow = window._pendingCustoRow || null;
    const savedCustoId = window._lastSavedCustoId || null;
    window._lastSavedCustoId = null;
    document.getElementById('custoModal').classList.remove('active');
    updateDropdowns(); // Refresh all dropdowns including in item rows
    if (isCompraModalOpen()) {
        if (!isEditing && savedCustoId && pendingCustoRow) {
            const ccSel = pendingCustoRow.querySelector('.item-cc');
            if (ccSel) {
                ccSel.value = savedCustoId;
                restoreFocusInsideCompraModal(ccSel);
            }
        } else {
            restoreFocusInsideCompraModal(pendingCustoRow?.querySelector('.item-cc') || window._compraReturnFocusEl);
        }
    }
    window._pendingCustoRow = null;
    if (currentSubTab === 'custo') renderGenericTab('custo');
}

async function handleSaveGeneric(e) {
    e.preventDefault();
    const id = document.getElementById('genericEditId').value;
    const isEditing = !!id;
    if (!canDo('compras_cadastros', isEditing ? 'edit' : 'add')) {
        alert(`Você não tem permissão para ${isEditing ? 'editar' : 'cadastrar'} neste painel.`);
        return;
    }
    const tab = document.getElementById('genericEditTab').value; // 'pagamento', 'especie' ou 'servicos'
    const nome = document.getElementById('genericInputNome').value.trim();

    if (!nome) return;

    let table = '';
    let configKey = '';
    if (tab === 'pagamento') {
        table = 'formas_pagamento';
        configKey = 'tiposPgto';
    } else if (tab === 'especie') {
        table = 'especies_nota';
        configKey = 'especiesNota';
    } else if (tab === 'servicos') {
        table = 'manutencao_servicos';
        const dup = (window.manutencaoServicos || []).find(s =>
            (s.descricao || '').trim().toUpperCase() === nome.toUpperCase() &&
            (!isEditing || String(s.id) !== String(id))
        );
        if (dup) {
            alert(`O serviço "${dup.descricao}" já está cadastrado!`);
            return;
        }
    }

    let savedGenericObj = null;
    const pendingServicoRow = window._pendingServicoRow || null;
    if (supabaseClient && table) {
        try {
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
            const data = tab === 'servicos' ? { descricao: nome } : { nome: nome };
            
            const { data: saved, error } = (id && isUuid)
                ? await supabaseClient.from(table).update(data).eq('id', id).select().single()
                : await supabaseClient.from(table).insert([data]).select().single();

            if (error) throw error;
            savedGenericObj = saved || null;

            if (tab === 'servicos') {
                if (!Array.isArray(window.manutencaoServicos)) window.manutencaoServicos = [];
                if (id && isUuid) {
                    const idx = window.manutencaoServicos.findIndex(x => String(x.id) === String(id));
                    if (idx !== -1) window.manutencaoServicos[idx] = saved;
                    else window.manutencaoServicos.push(saved);
                } else {
                    window.manutencaoServicos.push(saved);
                }
                window.manutencaoServicos.sort((a, b) => (a.descricao || '').localeCompare(b.descricao || '', 'pt-BR'));

                if (!isEditing && window._pendingServicoRow) {
                    const row = window._pendingServicoRow;
                    const descInput = row.querySelector('.item-servico-desc');
                    const idInput = row.querySelector('.item-servico-id');
                    if (descInput) {
                        descInput.value = saved.descricao || nome;
                        descInput.dataset.servicoId = saved.id;
                    }
                    if (idInput) idInput.value = saved.id;
                    if (typeof window.checkSimilarRecentItem === 'function') {
                        window.autoDetectRowPneu(row);
        window.checkSimilarRecentItem(row);
                    }
                    window._pendingServicoRow = null;
                }
                alert('Serviço salvo com sucesso!');
            } else {
                if (id && isUuid) {
                    const idx = config[configKey].findIndex(x => x.id == id);
                    if (idx !== -1) config[configKey][idx] = saved;
                } else {
                    config[configKey].push(saved);
                }
                alert(`${tab === 'pagamento' ? 'Forma de Pagamento' : 'Espécie'} salva com sucesso!`);
            }
        } catch (err) {
            console.error("Erro ao salvar no Supabase:", err);
            alert("Erro ao salvar: " + err.message);
            return;
        }
    }

    updateDropdowns();
    document.getElementById('genericModal').classList.remove('active');
    if (isCompraModalOpen()) {
        if (tab === 'especie' && !isEditing && savedGenericObj?.id) {
            const espEl = document.getElementById('especieId');
            if (espEl) {
                espEl.value = savedGenericObj.id;
                restoreFocusInsideCompraModal(espEl);
            }
        } else if (tab === 'pagamento' && !isEditing && savedGenericObj?.id) {
            const pgEl = document.getElementById('tipoPgtoId');
            if (pgEl) {
                pgEl.value = savedGenericObj.id;
                restoreFocusInsideCompraModal(pgEl);
            }
        } else if (tab === 'servicos' && pendingServicoRow) {
            restoreFocusInsideCompraModal(pendingServicoRow.querySelector('.item-qtd') || pendingServicoRow.querySelector('.item-servico-desc'));
        } else {
            restoreFocusInsideCompraModal(window._compraReturnFocusEl);
        }
    }
    if (currentSubTab === tab) {
        renderGenericTab(tab);
    }
}


// --- Gestão de Abas ---

window.switchTab = (tabName) => {
    currentTab = tabName;
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    
    // Select the button based on the tabName
    const targetBtn = Array.from(document.querySelectorAll('.tab-btn')).find(btn => {
        const onClick = btn.getAttribute('onclick');
        return onClick && onClick.includes(`'${tabName}'`);
    });
    
    if (targetBtn) targetBtn.classList.add('active');
    document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active'));
    
    if (tabName === 'compras') {
        document.getElementById('view-compras').classList.add('active');
        renderCompras();
    } else if (tabName === 'dashboard') {
        document.getElementById('view-dashboard').classList.add('active');
        updateDashboard();
        if (window.lucide) lucide.createIcons();
    } else if (tabName === 'cadastro') {
        document.getElementById('view-generic').classList.add('active');
        switchSubTab(currentSubTab);
    } else if (tabName === 'integracao') {
        document.getElementById('view-integracao').classList.add('active');
        if (window.renderIntegracao) window.renderIntegracao();
    } else if (tabName === 'vales') {
        document.getElementById('view-vales').classList.add('active');
        if (window.renderVales) window.renderVales();
    }
};

window.switchSubTab = (subTab) => {
    currentSubTab = subTab;
    document.querySelectorAll('.sub-tab-btn').forEach(btn => btn.classList.remove('active'));
    
    const targetBtn = Array.from(document.querySelectorAll('.sub-tab-btn')).find(btn => {
        const onClick = btn.getAttribute('onclick');
        return onClick && onClick.includes(`'${subTab}'`);
    });
    
    if (targetBtn) targetBtn.classList.add('active');
    renderGenericTab(subTab);
};

function renderGenericTab(tab) {
    const list = document.getElementById('genericTable');
    const thead = document.getElementById('thead-generic');
    if (!list || !thead) return;

    let data = [];
    let title = "";
    let colsDefs = [];

    let savedWidths = {};
    try {
        savedWidths = JSON.parse(localStorage.getItem('generic_' + tab + '_col_widths') || '{}');
    } catch (e) {}

    if (tab === 'fornecedores') { 
        data = config.fornecedores; 
        title = "Fornecedor"; 
        colsDefs = [
            { key: 'id', label: 'ID', width: '65px' },
            { key: 'nome', label: 'Nome / Razão Social', width: '220px' },
            { key: 'doc', label: 'Documento', width: '130px' },
            { key: 'plano', label: 'Plano de Contas', width: '150px' },
            { key: 'cidade', label: 'Cidade', width: '120px' },
            { key: 'actions', label: 'Ações', width: '75px', align: 'right' }
        ];
    }
    else if (tab === 'custo') { 
        data = config.centrosCusto; 
        title = "Centro de Custo"; 
        colsDefs = [
            { key: 'id', label: 'ID', width: '65px' },
            { key: 'nome', label: 'Nome / Descrição', width: '240px' },
            { key: 'cod', label: 'Código', width: '90px' },
            { key: 'actions', label: 'Ações', width: '75px', align: 'right' }
        ];
    }
    else if (tab === 'pagamento') { 
        data = config.tiposPgto; 
        title = "Forma de Pagamento"; 
        colsDefs = [
            { key: 'id', label: 'ID', width: '65px' },
            { key: 'nome', label: 'Forma de Pagamento', width: '260px' },
            { key: 'actions', label: 'Ações', width: '75px', align: 'right' }
        ];
    }
    else if (tab === 'especie') { 
        data = config.especiesNota || []; 
        title = "Espécie de Nota"; 
        colsDefs = [
            { key: 'id', label: 'ID', width: '65px' },
            { key: 'nome', label: 'Espécie de Nota', width: '260px' },
            { key: 'actions', label: 'Ações', width: '75px', align: 'right' }
        ];
    }
    else if (tab === 'servicos') {
        if ((!window.manutencaoServicos || window.manutencaoServicos.length === 0) && supabaseClient && !window._servicosGenericFetched) {
            window._servicosGenericFetched = true;
            supabaseClient.from('manutencao_servicos').select('id, descricao').order('descricao')
                .then(({ data: sv }) => {
                    if (sv && sv.length > 0) {
                        window.manutencaoServicos = sv;
                        if (currentSubTab === 'servicos') renderGenericTab('servicos');
                    }
                });
        }
        data = (window.manutencaoServicos || []).map(s => ({ id: s.id, nome: s.descricao || '' }));
        title = "Serviço";
        colsDefs = [
            { key: 'nome', label: 'Descrição do Serviço', width: '380px' },
            { key: 'actions', label: 'Ações', width: '75px', align: 'right' }
        ];
    }

    thead.innerHTML = `<tr>${colsDefs.map(c => {
        const alignStyle = c.align === 'right' ? 'text-align:right;' : '';
        const justify = c.align === 'right' ? 'flex-end' : 'flex-start';
        const effectiveWidth = savedWidths[c.key] ? (savedWidths[c.key] + 'px') : c.width;
        return `<th data-col-key="${c.key}" style="width:${effectiveWidth}; min-width:${effectiveWidth}; ${alignStyle}">
            <div style="display:flex; align-items:center; justify-content:${justify}; overflow:hidden; text-overflow:ellipsis;">
                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${c.label}</span>
            </div>
        </th>`;
    }).join('')}</tr>`;

    const search = document.getElementById('genericSearch').value.toLowerCase();
    const filtered = data.filter(d => (d.nome || '').toLowerCase().includes(search));

    document.getElementById('btnGenericAdd').onclick = () => quickAdd(tab);
    document.getElementById('btnGenericAdd').innerHTML = `<i data-lucide="plus"></i> Cadastrar ${title}`;

    list.innerHTML = filtered.map(d => {
        let cells = tab === 'servicos'
            ? `<td data-label="Descrição do Serviço" style="font-weight:700; font-size:0.74rem;">${d.nome}</td>`
            : `<td data-label="ID" style="white-space:nowrap;"><span style="font-family:'JetBrains Mono'; font-weight:700; font-size:0.72rem; color:var(--text-muted);">#${d.id}</span></td><td data-label="Nome / Descrição" style="font-weight:700; font-size:0.74rem;">${(d.parentId ? '<span style="color:var(--text-muted); font-size:0.75rem; margin-right:0.3rem;">↳</span>' : '') + d.nome}</td>`;
        if (tab === 'fornecedores') {
            let planoLabel = '<span style="color:var(--text-muted); font-size:0.70rem;">Sem vínculo</span>';
            if (d.plano_contas_id && config.categorias) {
                const cat = config.categorias.find(c => c.id === d.plano_contas_id);
                if (cat) {
                    planoLabel = `<span style="background:rgba(5, 150, 105, 0.12); color:#059669; border:1px solid rgba(5, 150, 105, 0.25); padding:1px 6px; border-radius:4px; font-weight:700; font-size:0.68rem;">${(cat.codigo ? `${cat.codigo} - ` : '') + cat.nome}</span>`;
                }
            }
            cells += `<td data-label="Documento" style="font-size:0.72rem; white-space:nowrap;">${d.cnpj_cpf || d.doc || '-'}</td><td data-label="Plano de Contas">${planoLabel}</td><td data-label="Cidade" style="font-size:0.72rem;">${d.cidade || '-'}</td>`;
        } else if (tab === 'custo') {
            cells += `<td data-label="Código" style="white-space:nowrap;"><span class="cod-badge" style="font-size:0.68rem; padding:1px 6px;">${d.cod || '-'}</span></td>`;
        }
        const safeNome = String(d.nome || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');
        return `
            <tr>
                ${cells}
                <td data-label="Ações" style="text-align:right; white-space:nowrap;">
                    <div class="table-actions" style="display:flex; gap:0.35rem; justify-content: flex-end;">
                        <button class="action-btn-mini" onclick="editGeneric('${tab}', '${d.id}', '${safeNome}')" data-perm="compras_cadastros:edit" title="Editar" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:var(--text-muted); border-radius:6px; cursor:pointer; width:24px; height:24px; display:inline-flex; align-items:center; justify-content:center;"><i data-lucide="edit-2" style="width:12px; height:12px;"></i></button>
                        <button class="action-btn-mini" onclick="deleteGeneric('${tab}', '${d.id}')" data-perm="compras_cadastros:delete" title="Excluir" style="background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.2); color:#ef4444; border-radius:6px; cursor:pointer; width:24px; height:24px; display:inline-flex; align-items:center; justify-content:center;"><i data-lucide="trash-2" style="width:12px; height:12px;"></i></button>
                    </div>
                </td>
            </tr>`;
    }).join('');
    if (window.lucide) lucide.createIcons();
    const tableEl = thead.closest('table');
    if (tableEl) makeTableResizable(tableEl, 'generic_' + tab + '_col_widths');
}

// ... Rest of common logic (editGeneric, deleteGeneric, saveConfig, loadColConfig, saveColConfig, toggleColPanel, renderColPanel, toggleColVisibility, resetColumns, Drag & Drop)

window.editGeneric = (tab, id, oldName) => {
    if (tab === 'fornecedores') { openFornecedorModal(id); return; }
    if (tab === 'custo') { openCustoModal(id); return; }
    
    window._pendingServicoRow = null;
    // Para outros (ex: pagamento, especie, servicos), usamos o modal genérico
    const modal = document.getElementById('genericModal');
    document.getElementById('genericEditId').value = id;
    document.getElementById('genericEditTab').value = tab;
    document.getElementById('genericInputNome').value = oldName;
    
    let title = 'Item';
    if (tab === 'pagamento') title = 'Forma de Pagamento';
    else if (tab === 'especie') title = 'Espécie de Nota';
    else if (tab === 'servicos') title = 'Serviço';
    
    document.getElementById('genericModalTitle').innerText = 'Editar ' + title;
    document.getElementById('genericSaveBtn').innerText = 'SALVAR ' + title.toUpperCase();
    modal.classList.add('active');
};

window.deleteGeneric = async (tab, id) => {
    if (!canDo('compras_cadastros', 'delete')) {
        alert('Você não tem permissão para excluir itens de cadastro.');
        return;
    }
    if (!confirm('Deseja excluir este item?')) return;
    
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

    if (supabaseClient && isUUID) {
        try {
            let table = '';
            if (tab === 'fornecedores') table = 'fornecedores';
            else if (tab === 'custo') table = 'centros_custo';
            else if (tab === 'pagamento') table = 'formas_pagamento';
            else if (tab === 'especie') table = 'especies_nota';
            else if (tab === 'servicos') table = 'manutencao_servicos';

            if (table) {
                const { error } = await supabaseClient.from(table).delete().eq('id', id);
                if (error) {
                    if (error.code === '23503') {
                        let detail = "Existem vínculos ativos que impedem a exclusão.";
                        if (error.message.includes("oficina_id_fkey") || error.message.includes("fornecedor_id_fkey")) {
                            detail = "Existem registros (Veículos, Compras ou Manutenções) vinculados a este item.";
                        } else if (error.message.includes("especie_id_fkey")) {
                            detail = "Existem NOTAS FISCAIS vinculadas a esta espécie.";
                        } else if (error.message.includes("centro_custo_id_fkey")) {
                            detail = "Existem ITENS DE NOTA vinculados a este centro de custo.";
                        } else if (error.message.includes("forma_pagamento_id_fkey")) {
                            detail = "Existem COMPRAS vinculadas a esta forma de pagamento.";
                        } else if (tab === 'servicos') {
                            detail = "Existem manutenções ou itens vinculados a este serviço.";
                        }
                        
                        alert(`⚠️ Atenção: Não é possível excluir este item.\n\n${detail}\n\nRemova os vínculos antes de tentar excluir novamente.`);
                    } else {
                        alert("Erro ao excluir no banco de dados: " + error.message);
                    }
                    return;
                }
            }
        } catch (err) {
            console.error("Erro na exclusão remota:", err);
            alert("Erro ao excluir: " + err.message);
            return;
        }
    }


    if (tab === 'fornecedores') config.fornecedores = config.fornecedores.filter(x => x.id != id);
    else if (tab === 'custo') config.centrosCusto = config.centrosCusto.filter(x => x.id != id);
    else if (tab === 'pagamento') config.tiposPgto = config.tiposPgto.filter(x => x.id != id);
    else if (tab === 'especie') config.especiesNota = (config.especiesNota || []).filter(x => x.id != id);
    else if (tab === 'servicos') window.manutencaoServicos = (window.manutencaoServicos || []).filter(x => String(x.id) !== String(id));
    
    updateDropdowns();
    renderGenericTab(tab);
};

function saveConfig() {
    updateDropdowns();
}

function loadColConfig() { /* No longer loading locally */ }

function saveColConfig() { /* No longer saving locally */ }

window.toggleColPanel = (tab) => {
    const panel = document.getElementById('colPanel-' + tab);
    const isOpen = panel.style.display !== 'none';
    panel.style.display = isOpen ? 'none' : 'block';
    if (!isOpen) renderColPanel(tab);
};

function renderColPanel(tab) {
    const list = document.getElementById('colList-' + tab);
    list.innerHTML = COL_DEFS[tab].map((col, idx) => `
        <div class="col-chip ${col.visible ? '' : 'hidden-col'}" draggable="true" data-tab="${tab}" data-idx="${idx}" ondragstart="onChipDragStart(event)" ondragover="onChipDragOver(event)" ondrop="onChipDrop(event)" ondragleave="onChipDragLeave(event)">
            <span class="col-chip-grip"><i data-lucide="grip-vertical" style="width:12px;"></i></span>
            <span class="col-chip-label">${col.label}</span>
            <button class="col-chip-eye" onclick="toggleColVisibility('${tab}', ${idx})"><i data-lucide="${col.visible ? 'eye' : 'eye-off'}" style="width:14px;"></i></button>
        </div>
    `).join('');
    if (window.lucide) lucide.createIcons();
}

window.toggleColVisibility = (tab, idx) => {
    COL_DEFS[tab][idx].visible = !COL_DEFS[tab][idx].visible;
    saveColConfig();
    renderColPanel(tab);
    renderCompras();
};

window.resetColumns = (tab) => {
    if (confirm('Restaurar visualização e larguras padrão das colunas?')) {
        const storageMap = {
            compras: 'compras_col_widths',
            vales: 'vales_col_widths',
            integracao: 'integracao_col_widths',
            generic: 'generic_col_widths'
        };
        const key = storageMap[tab] || `${tab}_col_widths`;
        localStorage.removeItem(key);
        if (tab === 'generic') {
            ['fornecedores', 'custo', 'pagamento', 'especie', 'servicos'].forEach(s => localStorage.removeItem('generic_' + s + '_col_widths'));
        }
        location.reload();
    }
};

let dragSrcIdx = null;
window.onChipDragStart = (e) => { dragSrcIdx = parseInt(e.currentTarget.dataset.idx); e.dataTransfer.effectAllowed = 'move'; };
window.onChipDragOver = (e) => { e.preventDefault(); e.currentTarget.classList.add('drag-over'); };
window.onChipDragLeave = (e) => { e.currentTarget.classList.remove('drag-over'); };
window.onChipDrop = (e) => {
    e.preventDefault();
    const tab = e.currentTarget.dataset.tab;
    const targetIdx = parseInt(e.currentTarget.dataset.idx);
    if (dragSrcIdx === targetIdx) return;
    const cols = COL_DEFS[tab];
    const [moved] = cols.splice(dragSrcIdx, 1);
    cols.splice(targetIdx, 0, moved);
    saveColConfig();
    renderColPanel(tab);
    renderCompras();
};

// --- Integração O.S. de Manutenção -> Compras (Fornecedor + Placa) ---
let openMaintOSList = [];
let currentLinkedOSObj = null;
let prevEditedCompraOsId = null;
let pendingOsReplaceContext = null;

function escapeCompraOsHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isOsItemPending(it) {
    const st = String(it?.status || 'PENDENTE').toUpperCase();
    return st === 'PENDENTE';
}

function getPendingOsItems(osObj) {
    if (!osObj) return [];
    const list = osObj.manutencao_os_itens || osObj.itens || [];
    return [...list]
        .filter(isOsItemPending)
        .sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
}

function computeOsStatusFromItems(items, currentStatus = 'ABERTA') {
    if (!Array.isArray(items) || items.length === 0) return currentStatus || 'ABERTA';
    const cur = String(currentStatus || 'ABERTA').toUpperCase();
    if (cur === 'CANCELADA') return 'CANCELADA';
    let pending = 0;
    let faturado = 0;
    let concluido = 0;
    items.forEach(it => {
        const st = String(it?.status || 'PENDENTE').toUpperCase();
        if (st === 'FATURADO') faturado++;
        else if (st === 'CONCLUIDO') concluido++;
        else pending++;
    });
    if (pending === items.length) {
        if (cur === 'EM_EXECUCAO' || cur === 'AGENDADA') return cur;
        return 'ABERTA';
    }
    if (pending > 0) return 'PARCIAL';
    if (faturado > 0) return 'FATURADA';
    if (concluido > 0) return 'CONCLUIDA';
    return cur || 'ABERTA';
}

function mergeOsNotaNumbers(existingStr, newNota) {
    const parts = [];
    const seen = new Set();
    const pushVal = (v) => {
        const s = String(v || '').trim();
        if (!s) return;
        const key = s.toUpperCase();
        if (!seen.has(key)) {
            seen.add(key);
            parts.push(s);
        }
    };
    String(existingStr || '').split(/[,;|]+/).forEach(pushVal);
    pushVal(newNota);
    return parts.length > 0 ? parts.join(', ') : null;
}

function isOsPartialSchemaMissing(err) {
    const msg = String(err?.message || err?.details || '').toLowerCase();
    const code = String(err?.code || '').toUpperCase();
    return code === '42703' || code === 'PGRST204' ||
        msg.includes('manutencao_os_itens.status') ||
        (msg.includes('column') && (msg.includes('status') || msg.includes('concluido_em') || msg.includes('concluido_por') || msg.includes('compra_id') || msg.includes('numero_nota')));
}

window._comprasOsHelpers = {
    isOsItemPending,
    getPendingOsItems,
    computeOsStatusFromItems,
    mergeOsNotaNumbers
};

function hasFilledCompraItemRows(rowsArg) {
    const rows = rowsArg ? Array.from(rowsArg) : Array.from(document.querySelectorAll('#itemsContainer .item-row'));
    if (rows.length === 0) return false;
    if (rows.length > 1) return true;
    return rows.some(r =>
        !!(r.querySelector('.item-produto')?.value) ||
        !!(r.querySelector('.item-produto-search')?.value?.trim()) ||
        !!(r.querySelector('.item-servico-desc')?.value?.trim())
    );
}

function applyCompraOsSelectionState(osObj) {
    currentLinkedOSObj = osObj || null;
    const osIdEl = document.getElementById('compraOsId');
    const osNumEl = document.getElementById('compraOsNumero');
    const sel = document.getElementById('compraOsSelect');
    const btnImp = document.getElementById('btnImportOsItems');

    if (osIdEl) osIdEl.value = osObj ? osObj.id : '';
    if (osNumEl) osNumEl.value = osObj ? (osObj.numero_os || '') : '';
    if (sel) sel.value = osObj ? osObj.id : '';
    if (btnImp) btnImp.style.display = osObj ? 'inline-flex' : 'none';
}

function openCompraOsReplaceConfirmModal(ctx) {
    const modal = document.getElementById('compraOsReplaceConfirmModal');
    const metaBox = document.getElementById('osReplaceMetaBox');
    const listBox = document.getElementById('osReplaceItemsList');
    const stockNotice = document.getElementById('osReplaceStockNotice');
    if (!modal || !ctx?.osObj) return;

    pendingOsReplaceContext = ctx;
    const osObj = ctx.osObj;
    const veh = (vehicles || []).find(v => String(v.id) === String(osObj.veiculo_id));
    const placa = veh ? veh.placa : 'N/I';
    const modelo = veh?.modelo ? ` • ${veh.modelo}` : '';
    const emissao = osObj.data_emissao ? formatDateBR(osObj.data_emissao) : '';
    const allOsItens = [...(osObj.manutencao_os_itens || osObj.itens || [])].sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
    const osItens = getPendingOsItems(osObj);
    const doneCount = allOsItens.length - osItens.length;

    if (metaBox) {
        metaBox.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.4rem;">
                <strong style="color:#059669; font-family:'JetBrains Mono', monospace; font-size:0.88rem;">${escapeCompraOsHtml(osObj.numero_os || 'O.S.')}</strong>
                <span style="font-size:0.74rem; font-weight:700; color:var(--text-muted);">${osItens.length} pendente(s)${doneCount > 0 ? ` de ${allOsItens.length} (${doneCount} já baixado(s))` : ''}${emissao ? ` • Emissão: ${escapeCompraOsHtml(emissao)}` : ''}</span>
            </div>
            <div style="margin-top:4px; font-weight:700; font-size:0.8rem;">Veículo: ${escapeCompraOsHtml(placa)}${escapeCompraOsHtml(modelo)}</div>
        `;
    }

    if (listBox) {
        listBox.innerHTML = osItens.map((it, idx) => {
            let ctrl = 'Sem controle futuro';
            if (it.controle_proxima_troca === 'KM' && it.intervalo_km) {
                ctrl = `A cada ${parseFloat(it.intervalo_km).toLocaleString('pt-BR')} km`;
            } else if (it.controle_proxima_troca === 'DATA' && it.intervalo_meses) {
                ctrl = `A cada ${it.intervalo_meses} mês(es)`;
            }
            return `
                <div style="display:flex; justify-content:space-between; align-items:center; gap:0.6rem; padding:0.48rem 0.7rem; border-radius:8px; background:rgba(148,163,184,0.1); border:1px solid rgba(148,163,184,0.22); font-size:0.78rem;">
                    <span style="font-weight:700; color:var(--text-main);">${idx + 1}. ${escapeCompraOsHtml(it.descricao || 'Serviço')}</span>
                    <span style="font-size:0.7rem; font-weight:700; color:#059669; white-space:nowrap;">${escapeCompraOsHtml(ctrl)}</span>
                </div>
            `;
        }).join('');
    }

    if (stockNotice) {
        const hasLockedOrig = !!(window.currentCompraStockLocked && document.querySelectorAll('#itemsContainer .item-row[data-is-original="true"]').length > 0);
        stockNotice.style.display = hasLockedOrig ? 'flex' : 'none';
    }

    modal.classList.add('active');
    if (window.lucide) lucide.createIcons();
}

window.cancelCompraOsReplaceConfirm = () => {
    const modal = document.getElementById('compraOsReplaceConfirmModal');
    if (modal) modal.classList.remove('active');

    const ctx = pendingOsReplaceContext;
    pendingOsReplaceContext = null;

    if (ctx && ctx.source !== 'reimport') {
        const prevId = ctx.prevOsId ? String(ctx.prevOsId) : '';
        const prevObj = ctx.prevOsObj || (prevId ? openMaintOSList.find(o => String(o.id) === prevId) || null : null);
        currentLinkedOSObj = prevObj;
        const osIdEl = document.getElementById('compraOsId');
        const osNumEl = document.getElementById('compraOsNumero');
        const sel = document.getElementById('compraOsSelect');
        const btnImp = document.getElementById('btnImportOsItems');
        if (osIdEl) osIdEl.value = prevId;
        if (osNumEl) osNumEl.value = ctx.prevOsNumero || (prevObj?.numero_os || '');
        if (sel) sel.value = prevId;
        if (btnImp) btnImp.style.display = prevId ? 'inline-flex' : 'none';
    }

    updateCompraOsValidationAndSuggestion();
};

window.confirmCompraOsReplace = () => {
    const modal = document.getElementById('compraOsReplaceConfirmModal');
    if (modal) modal.classList.remove('active');

    const ctx = pendingOsReplaceContext;
    pendingOsReplaceContext = null;
    if (!ctx || !ctx.osObj) return;

    applyCompraOsSelectionState(ctx.osObj);
    replaceItemsWithOsItems(ctx.osObj);
};

let pendingOsUnlinkedContext = null;

function openCompraOsUnlinkedAlertModal(osObj, saveOptions) {
    const modal = document.getElementById('compraOsUnlinkedAlertModal');
    const metaBox = document.getElementById('osUnlinkedMetaBox');
    const listBox = document.getElementById('osUnlinkedItemsList');
    if (!modal || !osObj) return;

    if (typeof window.hideLoader === 'function') window.hideLoader();
    pendingOsUnlinkedContext = {
        osObj,
        saveOptions: { ...(saveOptions || {}) }
    };

    const veh = (vehicles || []).find(v => String(v.id) === String(osObj.veiculo_id));
    const placa = veh ? veh.placa : 'N/I';
    const modelo = veh?.modelo ? ` • ${veh.modelo}` : '';
    const emissao = osObj.data_emissao ? formatDateBR(osObj.data_emissao) : '';
    const pendingItems = getPendingOsItems(osObj);
    const stTag = osObj.status === 'PARCIAL' ? ' [PARCIAL]' : (osObj.status === 'AGENDADA' ? ' [AGENDADA]' : (osObj.status === 'EM_EXECUCAO' ? ' [EM EXECUÇÃO]' : ''));

    if (metaBox) {
        metaBox.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.4rem;">
                <strong style="color:#059669; font-family:'JetBrains Mono', monospace; font-size:0.88rem;">${escapeCompraOsHtml((osObj.numero_os || 'O.S.') + stTag)}</strong>
                <span style="font-size:0.74rem; font-weight:700; color:var(--text-muted);">${pendingItems.length} serviço(s) pendente(s)${emissao ? ` • Emissão: ${escapeCompraOsHtml(emissao)}` : ''}</span>
            </div>
            <div style="margin-top:4px; font-weight:700; font-size:0.8rem;">Veículo: ${escapeCompraOsHtml(placa)}${escapeCompraOsHtml(modelo)}</div>
        `;
    }

    if (listBox) {
        listBox.innerHTML = pendingItems.length > 0
            ? pendingItems.map((it, idx) => `
                <div style="display:flex; justify-content:space-between; align-items:center; gap:0.6rem; padding:0.45rem 0.7rem; border-radius:8px; background:rgba(148,163,184,0.1); border:1px solid rgba(148,163,184,0.22); font-size:0.78rem;">
                    <span style="font-weight:700; color:var(--text-main);">${idx + 1}. ${escapeCompraOsHtml(it.descricao || 'Serviço')}</span>
                    <span style="font-size:0.68rem; font-weight:800; color:#b45309; white-space:nowrap;">PENDENTE</span>
                </div>
            `).join('')
            : `<div style="padding:0.55rem 0.7rem; font-size:0.78rem; color:var(--text-muted);">Sem detalhes de itens pendentes.</div>`;
    }

    modal.classList.add('active');
    if (window.lucide) lucide.createIcons();
}

window.backToEditFromOsUnlinkedAlert = () => {
    const modal = document.getElementById('compraOsUnlinkedAlertModal');
    if (modal) modal.classList.remove('active');
    pendingOsUnlinkedContext = null;

    const fornId = document.getElementById('fornecedorId')?.value || '';
    const panel = document.getElementById('compraOsPanel');
    const sel = document.getElementById('compraOsSelect');
    if (fornId && panel && panel.style.display === 'none' && typeof refreshCompraOsPanelForFornecedor === 'function') {
        refreshCompraOsPanelForFornecedor(fornId);
    }
    const targetEl = (panel && panel.style.display !== 'none' ? (sel || panel) : sel) || document.getElementById('compraForm');
    if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (sel && panel && panel.style.display !== 'none') {
        const prevShadow = sel.style.boxShadow;
        const prevBorder = sel.style.borderColor;
        sel.style.borderColor = '#d97706';
        sel.style.boxShadow = '0 0 0 4px rgba(245, 158, 11, 0.32)';
        setTimeout(() => sel.focus(), 120);
        setTimeout(() => {
            sel.style.borderColor = prevBorder;
            sel.style.boxShadow = prevShadow;
        }, 2200);
    }
};

window.confirmSaveCompraWithoutOs = () => {
    const modal = document.getElementById('compraOsUnlinkedAlertModal');
    if (modal) modal.classList.remove('active');

    const ctx = pendingOsUnlinkedContext;
    pendingOsUnlinkedContext = null;

    setTimeout(() => {
        handleSaveCompra(null, {
            ...(ctx?.saveOptions || {}),
            skipOsUnlinkedAlert: true
        });
    }, 0);
};

function replaceItemsWithOsItems(osObj) {
    if (!osObj) return;
    const osItens = getPendingOsItems(osObj);
    if (osItens.length === 0) {
        const totalItens = (osObj.manutencao_os_itens || osObj.itens || []).length;
        alert(totalItens > 0
            ? 'Todos os itens desta Ordem de Serviço já foram faturados/concluídos.'
            : 'Esta Ordem de Serviço não possui itens cadastrados.');
        return;
    }

    const container = document.getElementById('itemsContainer');
    if (container) {
        const hasLockedOrig = !!(window.currentCompraStockLocked && container.querySelectorAll('.item-row[data-is-original="true"]').length > 0);
        if (hasLockedOrig) {
            container.querySelectorAll('.item-row:not([data-is-original="true"])').forEach(r => r.remove());
        } else {
            container.innerHTML = '';
        }
    }

    const veh = (vehicles || []).find(v => String(v.id) === String(osObj.veiculo_id));
    const maintKm = osObj.km_atual || veh?.km_atual || '';

    osItens.forEach((it, idx) => {
        addItemRow({
            tipo: 'servico',
            produto: it.descricao || '',
            servicoId: it.servico_id || '',
            osItemId: it.id || '',
            quantidade: 1,
            valorUnitario: '',
            estoque: false,
            veiculoId: osObj.veiculo_id || '',
            maintControl: true,
            maintTipoId: it.tipo_id || '',
            maintAcaoId: it.acao_id || '',
            maintKm,
            maintControle: it.controle_proxima_troca || 'NENHUMA',
            maintIntervaloKm: it.intervalo_km || '',
            maintIntervaloMeses: it.intervalo_meses || ''
        }, idx === 0);
    });

    if (typeof calculateTotal === 'function') calculateTotal();
    updateCompraOsValidationAndSuggestion();
    if (window.lucide) lucide.createIcons();
}

function isCompraOsSchemaMissing(err) {
    const msg = String(err?.message || err?.details || '').toLowerCase();
    const code = String(err?.code || '').toUpperCase();
    return code === '42P01' || code === '42703' || code === 'PGRST204' || code === 'PGRST205' ||
        msg.includes('manutencao_ordens_servico') || msg.includes('manutencao_os_id');
}

async function loadOpenMaintOS(includeOsId = null) {
    openMaintOSList = [];
    const client = window.authClient || supabaseClient;
    if (!client) return;

    try {
        let res = await client
            .from('manutencao_ordens_servico')
            .select('*, manutencao_os_itens(*)')
            .in('status', ['ABERTA', 'AGENDADA', 'EM_EXECUCAO', 'PARCIAL'])
            .order('numero_seq', { ascending: false });

        if (res.error && isCompraOsSchemaMissing(res.error)) {
            openMaintOSList = [];
            return;
        }
        if (res.error) throw res.error;
        openMaintOSList = (res.data || []).filter(o =>
            getPendingOsItems(o).length > 0 ||
            (includeOsId && String(o.id) === String(includeOsId))
        );

        if (includeOsId && !openMaintOSList.some(o => String(o.id) === String(includeOsId))) {
            const { data: extraOs } = await client
                .from('manutencao_ordens_servico')
                .select('*, manutencao_os_itens(*)')
                .eq('id', includeOsId)
                .maybeSingle();
            if (extraOs) openMaintOSList.unshift(extraOs);
        }
    } catch (err) {
        console.warn('[Compras <- O.S.] Aviso ao buscar O.S. em aberto:', err);
    }
}

function resetCompraOsUI() {
    currentLinkedOSObj = null;
    pendingOsReplaceContext = null;
    pendingOsUnlinkedContext = null;
    const replaceModal = document.getElementById('compraOsReplaceConfirmModal');
    if (replaceModal) replaceModal.classList.remove('active');
    const unlinkedModal = document.getElementById('compraOsUnlinkedAlertModal');
    if (unlinkedModal) unlinkedModal.classList.remove('active');
    const osIdEl = document.getElementById('compraOsId');
    const osNumEl = document.getElementById('compraOsNumero');
    const panel = document.getElementById('compraOsPanel');
    const sel = document.getElementById('compraOsSelect');
    const btnImp = document.getElementById('btnImportOsItems');
    const badge = document.getElementById('compraOsValidationBadge');
    const banner = document.getElementById('compraOsSuggestionBanner');

    if (osIdEl) osIdEl.value = '';
    if (osNumEl) osNumEl.value = '';
    if (sel) sel.value = '';
    if (panel) panel.style.display = 'none';
    if (btnImp) btnImp.style.display = 'none';
    if (badge) badge.style.display = 'none';
    if (banner) banner.style.display = 'none';
}

function refreshCompraOsPanelForFornecedor(fornecedorId, forceSelectedOsId = null) {
    const panel = document.getElementById('compraOsPanel');
    const sel = document.getElementById('compraOsSelect');
    const countBadge = document.getElementById('compraOsCountBadge');
    const osIdEl = document.getElementById('compraOsId');
    const osNumEl = document.getElementById('compraOsNumero');
    if (!panel || !sel) return;

    if (!fornecedorId) {
        resetCompraOsUI();
        return;
    }

    const matches = openMaintOSList.filter(o => String(o.oficina_id) === String(fornecedorId));
    if (matches.length === 0) {
        currentLinkedOSObj = null;
        if (osIdEl) osIdEl.value = '';
        if (osNumEl) osNumEl.value = '';
        panel.style.display = 'none';
        updateCompraOsValidationAndSuggestion();
        return;
    }

    if (countBadge) {
        countBadge.innerText = `${matches.length} ${matches.length === 1 ? 'aberta' : 'abertas'}`;
    }

    const desiredId = forceSelectedOsId !== null ? String(forceSelectedOsId || '') : String(osIdEl?.value || '');
    sel.innerHTML = `<option value="">Sem vínculo de O.S. (lançamento normal)</option>` + matches.map(o => {
        const veh = (vehicles || []).find(v => String(v.id) === String(o.veiculo_id));
        const placa = veh ? veh.placa : 'VEÍCULO N/I';
        const modelo = veh?.modelo ? ` (${veh.modelo})` : '';
        const dt = o.data_emissao ? formatDateBR(o.data_emissao) : '';
        const totalItens = (o.manutencao_os_itens || []).length;
        const pendItens = getPendingOsItems(o).length;
        const stTag = o.status === 'PARCIAL' ? ' [PARCIAL]' : (o.status === 'AGENDADA' ? ' [AGENDADA]' : (o.status === 'EM_EXECUCAO' ? ' [EM EXEC.]' : ''));
        const itemLabel = pendItens < totalItens ? `${pendItens}/${totalItens} pend.` : `${totalItens} serv.`;
        return `<option value="${o.id}">${o.numero_os || 'O.S.'}${stTag} — ${placa}${modelo} • ${dt} • ${itemLabel}</option>`;
    }).join('');

    if (desiredId && matches.some(m => String(m.id) === desiredId)) {
        sel.value = desiredId;
        const found = matches.find(m => String(m.id) === desiredId);
        currentLinkedOSObj = found || null;
        if (osIdEl) osIdEl.value = found ? found.id : '';
        if (osNumEl) osNumEl.value = found ? (found.numero_os || '') : '';
    } else {
        sel.value = '';
        currentLinkedOSObj = null;
        if (osIdEl) osIdEl.value = '';
        if (osNumEl) osNumEl.value = '';
    }

    panel.style.display = 'block';
    const btnImp = document.getElementById('btnImportOsItems');
    if (btnImp) btnImp.style.display = currentLinkedOSObj ? 'inline-flex' : 'none';

    updateCompraOsValidationAndSuggestion();
    if (window.lucide) lucide.createIcons();
}

window.handleCompraOsSelect = (osId) => {
    const prevOsId = document.getElementById('compraOsId')?.value || '';
    const prevOsNumero = document.getElementById('compraOsNumero')?.value || '';
    const prevOsObj = currentLinkedOSObj || (prevOsId ? openMaintOSList.find(o => String(o.id) === String(prevOsId)) || null : null);

    if (!osId) {
        applyCompraOsSelectionState(null);
        updateCompraOsValidationAndSuggestion();
        return;
    }

    const osObj = openMaintOSList.find(o => String(o.id) === String(osId)) || null;
    if (!osObj) return;

    if (String(prevOsId) === String(osObj.id)) {
        applyCompraOsSelectionState(osObj);
        updateCompraOsValidationAndSuggestion();
        return;
    }

    const hasFilled = hasFilledCompraItemRows();
    if (!hasFilled) {
        applyCompraOsSelectionState(osObj);
        replaceItemsWithOsItems(osObj);
        return;
    }

    if (getPendingOsItems(osObj).length === 0) {
        const totalItens = (osObj.manutencao_os_itens || osObj.itens || []).length;
        alert(totalItens > 0
            ? 'Todos os itens desta Ordem de Serviço já foram faturados/concluídos.'
            : 'Esta Ordem de Serviço não possui itens cadastrados.');
        applyCompraOsSelectionState(osObj);
        updateCompraOsValidationAndSuggestion();
        return;
    }

    openCompraOsReplaceConfirmModal({
        osObj,
        prevOsId,
        prevOsNumero,
        prevOsObj,
        source: 'select'
    });
};

window.importItemsFromSelectedOs = (skipConfirm = false) => {
    if (!currentLinkedOSObj) return;
    if (getPendingOsItems(currentLinkedOSObj).length === 0) {
        const totalItens = (currentLinkedOSObj.manutencao_os_itens || currentLinkedOSObj.itens || []).length;
        alert(totalItens > 0
            ? 'Todos os itens desta Ordem de Serviço já foram faturados/concluídos.'
            : 'Esta Ordem de Serviço não possui itens cadastrados.');
        return;
    }

    if (!skipConfirm && hasFilledCompraItemRows()) {
        openCompraOsReplaceConfirmModal({
            osObj: currentLinkedOSObj,
            prevOsId: currentLinkedOSObj.id,
            prevOsNumero: currentLinkedOSObj.numero_os || '',
            prevOsObj: currentLinkedOSObj,
            source: 'reimport'
        });
        return;
    }

    replaceItemsWithOsItems(currentLinkedOSObj);
};

function updateCompraOsValidationAndSuggestion() {
    const badge = document.getElementById('compraOsValidationBadge');
    const banner = document.getElementById('compraOsSuggestionBanner');
    const suggText = document.getElementById('compraOsSuggestionText');
    const btnQuick = document.getElementById('btnQuickLinkSuggestedOs');
    const fornecedorId = document.getElementById('fornecedorId')?.value || '';
    const itemVehIds = Array.from(document.querySelectorAll('#itemsContainer .item-row .item-veiculo'))
        .map(el => el.value)
        .filter(Boolean);

    if (currentLinkedOSObj) {
        if (banner) banner.style.display = 'none';
        if (badge) {
            const veh = (vehicles || []).find(v => String(v.id) === String(currentLinkedOSObj.veiculo_id));
            const placaOs = veh ? veh.placa : 'N/I';
            const fornOk = String(currentLinkedOSObj.oficina_id) === String(fornecedorId);
            const placaOk = itemVehIds.some(vid => String(vid) === String(currentLinkedOSObj.veiculo_id));

            badge.style.display = 'inline-block';
            if (fornOk && placaOk) {
                badge.innerText = `✓ Validado: ${currentLinkedOSObj.numero_os || 'O.S.'} • Placa ${placaOs}`;
                badge.style.background = 'rgba(16, 185, 129, 0.16)';
                badge.style.color = '#047857';
                badge.style.border = '1px solid rgba(16, 185, 129, 0.4)';
            } else if (!fornOk) {
                badge.innerText = `⚠ Fornecedor diferente da ${currentLinkedOSObj.numero_os || 'O.S.'}`;
                badge.style.background = 'rgba(239, 68, 68, 0.14)';
                badge.style.color = '#dc2626';
                badge.style.border = '1px solid rgba(239, 68, 68, 0.4)';
            } else {
                badge.innerText = `⚠ Inclua a placa ${placaOs} nos itens para validar`;
                badge.style.background = 'rgba(245, 158, 11, 0.16)';
                badge.style.color = '#b45309';
                badge.style.border = '1px solid rgba(245, 158, 11, 0.4)';
            }
        }
        return;
    }

    if (badge) badge.style.display = 'none';

    if (fornecedorId && itemVehIds.length > 0) {
        const matchedOs = openMaintOSList.find(o =>
            String(o.oficina_id) === String(fornecedorId) &&
            itemVehIds.some(vid => String(vid) === String(o.veiculo_id))
        );
        if (matchedOs && banner && suggText && btnQuick) {
            const veh = (vehicles || []).find(v => String(v.id) === String(matchedOs.veiculo_id));
            suggText.innerHTML = `Existe uma O.S. em aberto para esta oficina e placa: <strong>${matchedOs.numero_os || 'O.S.'} (${veh?.placa || ''})</strong>.`;
            btnQuick.onclick = () => {
                window.handleCompraOsSelect(matchedOs.id);
            };
            banner.style.display = 'flex';
            return;
        }
    }

    if (banner) banner.style.display = 'none';
}

// --- Modal ---

window.openCompraModal = async (id = null) => {
    if (typeof window.showLoader === 'function') window.showLoader();
    try {
        if (id) {
            let comp = compras.find(c => String(c.id) === String(id));
            if (!comp) {
                const client = window.authClient || supabaseClient;
                if (client) {
                    const { data: dbComp } = await client.from('compras').select('*').eq('id', id).maybeSingle();
                    if (dbComp) {
                        const [itensRes, addsRes, parcsRes] = await Promise.all([
                            client.from('compra_itens').select('*').eq('compra_id', id),
                            client.from('compra_adicionais').select('*').eq('compra_id', id),
                            client.from('compra_parcelas').select('*').eq('compra_id', id).order('numero_parcela', { ascending: true }).order('numero_parcela', { ascending: true })
                        ]);
                        comp = {
                            ...dbComp,
                            data: toStandardYYYYMMDD(dbComp.data_emissao),
                            numeroNota: dbComp.numero_nota,
                            especieId: dbComp.especie_id,
                            fornecedorId: dbComp.fornecedor_id,
                            formaPgtoId: dbComp.forma_pagamento_id,
                            categoriaId: dbComp.categoria_id,
                            vencimento: toStandardYYYYMMDD(dbComp.data_vencimento),
                            valorTotal: parseFloat(dbComp.valor_total || 0),
                            qtdParcelas: dbComp.qtd_parcelas,
                            financeiro: dbComp.financeiro_parcelado,
                            integradoFinanceiro: dbComp.integrado_financeiro,
                            dataIntegracao: dbComp.data_integracao,
                            parentFaturamentoId: dbComp.parent_faturamento_id,
                            consolidadoVales: dbComp.consolidado_vales || false,
                            itens: (itensRes.data || []).map(it => ({
                                id: it.id,
                                tipo: it.tipo,
                                produto: it.produto,
                                marca: it.marca,
                                quantidade: parseFloat(it.quantidade),
                                valorUnitario: parseFloat(it.valor_unitario),
                                valorVenda: 0,
                                estoque: it.estoque,
                                veiculoId: it.vinculo_veiculo_id,
                                pessoa: it.vinculo_pessoa,
                                centroCustoId: it.centro_custo_id,
                                observacao: it.observacao || '',
                                categoriaId: it.categoria_id,
                                produtoId: it.produto_id,
                                maintControl: it.maint_control,
                                maintTipoId: it.maint_tipo_id,
                                maintAcaoId: it.maint_acao_id,
                                maintControle: it.maint_controle,
                                maintIntervaloKm: it.maint_intervalo_km,
                                maintIntervaloMeses: it.maint_intervalo_meses,
                                maintGarantia: it.maint_garantia,
                                maintMesesGarantia: it.maint_meses_garantia,
                                maintKm: it.maint_km
                            })),
                            adicionais: addsRes.data || [],
                            parcelasData: (parcsRes.data || []).sort((a, b) => (a.numero_parcela || 0) - (b.numero_parcela || 0)).map(p => ({
                                numero_parcela: p.numero_parcela,
                                data: p.data_vencimento || p.data,
                                valor: parseFloat(p.valor || 0)
                            }))
                        };
                        compras.unshift(comp);
                    }
                }
            }

            if (comp && (comp.integradoFinanceiro === true || comp.integrado_financeiro === true)) {
                if (typeof window.hideLoader === 'function') window.hideLoader();
                alert('⚠️ Esta nota fiscal já foi integrada ao setor Financeiro (Contas a Pagar) e não pode ser alterada.\n\nPara modificá-la, solicite ao setor Financeiro que exclua o lançamento correspondente para que a nota retorne.');
                return;
            }
            if (!canDo('compras_historico', 'edit')) {
                if (typeof window.hideLoader === 'function') window.hideLoader();
                alert('Você não tem permissão para editar compras.');
                return;
            }
        } else {
            if (!canDo('compras_historico', 'add')) {
                alert('Você não tem permissão para lançar compras.');
                return;
            }
        }
        await loadConfigFromSupabase();
        await loadInventoryProducts();
        await loadVehicles();
        await loadDrivers();
        const modal = document.getElementById('compraModal');
        const form = document.getElementById('compraForm');
        modal.classList.add('active');
        form.reset();
        const fId = document.getElementById('fornecedorId');
        const fSearch = document.getElementById('fornecedorSearch');
        if (fId) fId.value = '';
        if (fSearch) fSearch.value = '';
        const catId = document.getElementById('categoriaId');
        const catSearch = document.getElementById('categoriaSearch');
        if (catId) catId.value = '';
        if (catSearch) catSearch.value = '';
        document.getElementById('itemsContainer').innerHTML = '';
        document.getElementById('additionalContainer').innerHTML = '';
        const descContainer = document.getElementById('descontoContainer');
        if (descContainer) descContainer.innerHTML = '';
        document.getElementById('parcelasContainer').innerHTML = '';
        document.getElementById('parcelasSection').style.display = 'none';
        document.getElementById('toggleParcelas').classList.remove('active');
        document.getElementById('qtdParcWrapper').style.opacity = '0.5';
        document.getElementById('qtdParcWrapper').style.pointerEvents = 'none';
        if (document.getElementById('prazoParcWrapper')) {
            document.getElementById('prazoParcWrapper').style.opacity = '0.5';
            document.getElementById('prazoParcWrapper').style.pointerEvents = 'none';
        }
        const chkCompraFixar = document.getElementById('chkCompraFixarMesmoDia');
        if (chkCompraFixar) chkCompraFixar.checked = false;

        const alertEl = document.getElementById('dupNotaAlert');
        if (alertEl) alertEl.style.display = 'none';
        const inputNota = document.getElementById('numNota');
        if (inputNota) {
            inputNota.style.borderColor = '';
            inputNota.style.background = '';
        }
        window.compraHasDuplicate = false;

        const editIdHidden = document.getElementById('compraEditId');
        const modalTitle = document.querySelector('#compraModal .modal-title');
        prevEditedCompraOsId = null;
        resetCompraOsUI();

        const targetCompForOs = id ? compras.find(item => item.id == id) : null;
        await loadOpenMaintOS(targetCompForOs?.manutencao_os_id || null);

        if (id) {
            editId = id;
            if (editIdHidden) editIdHidden.value = id;
            if (modalTitle) modalTitle.innerText = 'Editar Compra / Despesa';
            document.getElementById('labelCodUnico').innerHTML = `<span style="color:#059669; font-weight:800;">COD: ${id}</span> <span style="margin-left:6px; font-size:0.7rem; color:#b45309; background:#fef3c7; border:1px solid #fde68a; padding:2px 8px; border-radius:6px; font-weight:800;">MODO EDIÇÃO</span>`;
            document.getElementById('labelCodUnico').dataset.value = id;

            const c = compras.find(item => item.id == id);
            if (c) populateModal(c);
        } else {
            editId = null;
            if (editIdHidden) editIdHidden.value = '';
            if (modalTitle) modalTitle.innerText = 'Entrada de Nota / Despesa';
            if (typeof applyStockItemLock === 'function') applyStockItemLock(false);
            const uniqueId = 'NC-' + Date.now().toString().slice(-6);
            document.getElementById('labelCodUnico').innerText = 'COD: ' + uniqueId;
            document.getElementById('labelCodUnico').dataset.value = uniqueId;
            addItemRow();
            document.getElementById('dataCompra').valueAsDate = new Date();
            const vInput = document.getElementById('vencimentoNota');
            vInput.disabled = false;
            vInput.valueAsDate = new Date();
            if (vInput.parentElement) {
                vInput.parentElement.style.opacity = '1';
                vInput.parentElement.style.pointerEvents = 'auto';
            }
        }
        calculateTotal();

        setTimeout(() => {
            const dataInput = document.getElementById('dataCompra');
            if (dataInput) dataInput.focus();
        }, 100);
    } finally {
        if (typeof window.hideLoader === 'function') window.hideLoader();
    }
};

window.openViewModal = async (id) => {
    let c = compras.find(item => item.id == id);
    if (!c) {
        const client = window.authClient || supabaseClient;
        if (client) {
            const { data: dbComp } = await client.from('compras').select('*').eq('id', id).maybeSingle();
            if (dbComp) {
                const [itensRes, addsRes, parcsRes] = await Promise.all([
                    client.from('compra_itens').select('*').eq('compra_id', id),
                    client.from('compra_adicionais').select('*').eq('compra_id', id),
                    client.from('compra_parcelas').select('*').eq('compra_id', id).order('numero_parcela', { ascending: true })
                ]);
                c = {
                    ...dbComp,
                    data: toStandardYYYYMMDD(dbComp.data_emissao),
                    numeroNota: dbComp.numero_nota,
                    especieId: dbComp.especie_id,
                    fornecedorId: dbComp.fornecedor_id,
                    formaPgtoId: dbComp.forma_pagamento_id,
                    categoriaId: dbComp.categoria_id,
                    vencimento: toStandardYYYYMMDD(dbComp.data_vencimento),
                    valorTotal: parseFloat(dbComp.valor_total || 0),
                    qtdParcelas: dbComp.qtd_parcelas,
                    financeiro: dbComp.financeiro_parcelado,
                    integradoFinanceiro: dbComp.integrado_financeiro,
                    dataIntegracao: dbComp.data_integracao,
                    parentFaturamentoId: dbComp.parent_faturamento_id,
                    consolidadoVales: dbComp.consolidado_vales || false,
                    itens: (itensRes.data || []).map(it => ({
                        id: it.id,
                        tipo: it.tipo,
                        produto: it.produto,
                        marca: it.marca,
                        quantidade: parseFloat(it.quantidade),
                        valorUnitario: parseFloat(it.valor_unitario),
                        valorVenda: 0,
                        estoque: it.estoque,
                        veiculoId: it.vinculo_veiculo_id,
                        pessoa: it.vinculo_pessoa,
                        centroCustoId: it.centro_custo_id,
                        categoriaId: it.categoria_id,
                        observacao: it.observacao || '',
                        produtoId: it.produto_id,
                        servicoId: it.servico_id,
                        maintControl: it.maint_control,
                        maintTipoId: it.maint_tipo_id,
                        maintAcaoId: it.maint_acao_id,
                        maintKm: it.maint_km,
                        maintControle: it.maint_controle,
                        maintIntervaloKm: it.maint_intervalo_km,
                        maintIntervaloMeses: it.maint_intervalo_meses,
                        maintGarantia: it.maint_garantia,
                        maintMesesGarantia: it.maint_meses_garantia
                    })),
                    adicionais: addsRes.data || [],
                    parcelasData: (parcsRes.data || []).sort((a, b) => (a.numero_parcela || 0) - (b.numero_parcela || 0)).map(p => ({
                        numero_parcela: p.numero_parcela,
                        data: p.data_vencimento || p.data,
                        valor: parseFloat(p.valor || 0)
                    }))
                };
                compras.unshift(c);
            }
        }
    }
    if (!c) return;

    const modal = document.getElementById('viewCompraModal');
    modal.classList.add('active');

    document.getElementById('viewCodUnico').innerText = 'COD: ' + c.id;
    document.getElementById('viewData').innerText = formatDateBR(c.data || c.data_emissao);
    document.getElementById('viewNumNota').innerText = '#' + (c.numeroNota || c.numero_nota || 'S/N');
    
    const vencText = (c.vencimento || c.data_vencimento) ? formatDateBR(c.vencimento || c.data_vencimento) : 'N/A';
    document.getElementById('viewVencimento').innerText = vencText;
    
    const esp = (config.especiesNota || []).find(e => e.id == (c.especieId || c.especie_id));
    document.getElementById('viewEspecie').innerText = esp ? esp.nome : '-';
    
    const forn = (config.fornecedores || []).find(f => f.id == (c.fornecedorId || c.fornecedor_id));
    document.getElementById('viewFornecedor').innerText = forn ? forn.nome : 'NÃO IDENTIFICADO';
    
    const pgto = (config.tiposPgto || []).find(p => p.id == (c.formaPgtoId || c.forma_pagamento_id));
    document.getElementById('viewFormaPgto').innerText = pgto ? pgto.nome : '-';

    document.getElementById('viewTotalValue').innerText = `R$ ${parseFloat(c.valorTotal || c.valor_total || 0).toLocaleString('pt-BR', {minimumFractionDigits: 2})}`;

    // Parcelado status
    const isParcelado = c.financeiro || c.financeiro_parcelado || ((c.qtdParcelas || c.qtd_parcelas) > 1) || (c.parcelasData && c.parcelasData.length > 0);
    const qtdParc = c.qtdParcelas || c.qtd_parcelas || (c.parcelasData ? c.parcelasData.length : 1);
    const elParcelado = document.getElementById('viewParcelado');
    if (elParcelado) {
        elParcelado.innerText = isParcelado ? `SIM (${qtdParc}x)` : 'NÃO (À vista)';
        elParcelado.style.color = isParcelado ? '#059669' : '#475569';
    }

    // Plano de Contas (Registrado no Lançamento)
    let planoContasFormatted = 'NÃO ESPECIFICADO';
    if (c.categoriaId || c.categoria_id) {
        const cat = (config.categorias || []).find(x => x.id == (c.categoriaId || c.categoria_id));
        if (cat) {
            const cod = cat.codigo || cat.cod;
            planoContasFormatted = cod ? `${cod} - ${cat.nome}` : cat.nome;
        }
    } else if (c.categoria_nome || c.categoriaNome) {
        planoContasFormatted = c.categoria_nome || c.categoriaNome;
    }

    if (planoContasFormatted === 'NÃO ESPECIFICADO') {
        const planoSet = new Set();
        (c.itens || c.items || []).forEach(it => {
            if (it.categoriaId || it.categoria_id) {
                const cat = (config.categorias || []).find(x => x.id == (it.categoriaId || it.categoria_id));
                if (cat) {
                    const cod = cat.codigo || cat.cod;
                    planoSet.add(cod ? `${cod} - ${cat.nome}` : cat.nome);
                }
            }
        });
        if (planoSet.size > 0) {
            planoContasFormatted = Array.from(planoSet).join(' | ');
        }
    }

    const elPlano = document.getElementById('viewPlanoContas');
    if (elPlano) elPlano.innerText = planoContasFormatted;

    // Resolver Ordem de Serviço (O.S.) vinculada à Nota
    const escapeViewOsHtml = (str) => String(str == null ? '' : str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const normalizeOsItemText = (str) => String(str || '')
        .replace(/\[ID:[^\]]+\]\s*/gi, '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();

    let linkedOsObj = null;
    if (c.manutencao_os_id) {
        linkedOsObj = (openMaintOSList || []).find(o => String(o.id) === String(c.manutencao_os_id)) || null;
    }
    const osClient = window.authClient || supabaseClient;
    if (!linkedOsObj && osClient && c.manutencao_os_id) {
        try {
            const { data: osData } = await osClient
                .from('manutencao_ordens_servico')
                .select('*, manutencao_os_itens(*)')
                .eq('id', c.manutencao_os_id)
                .maybeSingle();
            if (osData) linkedOsObj = osData;
        } catch (osFetchErr) {
            console.warn('[Compras -> ViewModal] Erro ao buscar O.S. vinculada:', osFetchErr);
        }
    }
    if (!linkedOsObj && osClient && c.id) {
        try {
            const { data: osByCompra } = await osClient
                .from('manutencao_ordens_servico')
                .select('*, manutencao_os_itens(*)')
                .eq('compra_id', String(c.id))
                .maybeSingle();
            if (osByCompra) linkedOsObj = osByCompra;
        } catch (osFallbackErr) {
            console.warn('[Compras -> ViewModal] Erro no fallback por compra_id:', osFallbackErr);
        }
    }

    const linkedOsNum = linkedOsObj?.numero_os || c.manutencao_os_numero || '';
    const linkedOsItens = linkedOsObj?.manutencao_os_itens || linkedOsObj?.itens || [];
    const elViewOsBadge = document.getElementById('viewOsBadge');
    const elViewOsBlock = document.getElementById('viewOsInfoBlock');
    const elViewOsContent = document.getElementById('viewOsInfoContent');

    if (linkedOsNum) {
        if (elViewOsBadge) {
            elViewOsBadge.style.display = 'inline-flex';
            elViewOsBadge.innerHTML = `<i data-lucide="clipboard-list" style="width:13px; height:13px;"></i> ${escapeViewOsHtml(linkedOsNum)}`;
        }
        if (elViewOsBlock && elViewOsContent) {
            const osVeh = linkedOsObj?.veiculo_id ? (vehicles || []).find(v => String(v.id) === String(linkedOsObj.veiculo_id)) : null;
            const osStatus = String(linkedOsObj?.status || 'FATURADA').toUpperCase();
            const osStatusLabel = ({
                FATURADA: 'FATURADA',
                PARCIAL: 'PARCIAL',
                CONCLUIDA: 'CONCLUÍDA',
                AGENDADA: 'AGENDADA',
                EM_EXECUCAO: 'EM EXECUÇÃO',
                CANCELADA: 'CANCELADA',
                ABERTA: 'ABERTA'
            })[osStatus] || osStatus;
            const osEmissao = linkedOsObj?.data_emissao ? formatDateBR(linkedOsObj.data_emissao) : '';
            const osAgend = linkedOsObj?.data_agendamento ? formatDateBR(linkedOsObj.data_agendamento) : '';
            const osForn = linkedOsObj?.oficina_id ? (config.fornecedores || []).find(f => String(f.id) === String(linkedOsObj.oficina_id)) : null;
            elViewOsContent.innerHTML = `
                <span style="background:#4f46e5; color:#ffffff; padding:2px 9px; border-radius:6px; font-family:'JetBrains Mono', monospace; font-weight:800; font-size:0.78rem;">${escapeViewOsHtml(linkedOsNum)}</span>
                <span style="background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; padding:2px 8px; border-radius:999px; font-size:0.7rem; font-weight:800;">${escapeViewOsHtml(osStatusLabel)}</span>
                ${osVeh ? `<span style="background:#ffffff; color:#0f172a; border:1px solid #c7d2fe; padding:2px 8px; border-radius:6px; font-size:0.76rem; font-weight:800;">🚗 ${escapeViewOsHtml(osVeh.placa)}${osVeh.modelo ? ' • ' + escapeViewOsHtml(osVeh.modelo) : ''}</span>` : ''}
                ${osForn ? `<span style="font-size:0.78rem; color:#312e81;">Oficina: <strong>${escapeViewOsHtml(osForn.nome)}</strong></span>` : ''}
                ${osEmissao ? `<span style="font-size:0.78rem; color:#4338ca;">Emissão: <strong>${escapeViewOsHtml(osEmissao)}</strong></span>` : ''}
                ${osAgend ? `<span style="font-size:0.78rem; color:#6d28d9;">Agend.: <strong>${escapeViewOsHtml(osAgend)}</strong></span>` : ''}
                ${linkedOsItens.length > 0 ? `<span style="font-size:0.76rem; color:#4338ca;">(${linkedOsItens.length} serviço(s) na O.S.)</span>` : ''}
            `;
            elViewOsBlock.style.display = 'block';
        }
    } else {
        if (elViewOsBadge) {
            elViewOsBadge.style.display = 'none';
            elViewOsBadge.innerHTML = '';
        }
        if (elViewOsBlock) elViewOsBlock.style.display = 'none';
    }

    // Usuário que registrou e Data do Registro
    const usuarioNome = c.usuario_registro || c.responsavel || c.created_by_name || c.usuario || 'SISTEMA / REGISTRO ANTERIOR';
    const regDateRaw = c.created_at || c.data_registro;
    const regDateStr = regDateRaw ? formatDateTimeBR(regDateRaw) : formatDateBR(c.data || c.data_emissao);
    
    // Usuário de alteração (se houver)
    const altUsuarioNome = c.usuario_alteracao || c.updated_by_name || c.alterado_por || null;
    const altDateRaw = c.data_alteracao || c.updated_at || c.data_atualizacao || null;
    const altDateStr = altDateRaw ? formatDateTimeBR(altDateRaw) : '';

    let alteracaoHtml = '';
    if (altUsuarioNome) {
        alteracaoHtml = `
            <div style="margin-top: 4px; font-size: 0.78rem; color: #b45309; display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap;">
                <span style="display:inline-flex; align-items:center; gap:4px; font-weight:700;"><i data-lucide="edit-3" style="width:13px; height:13px; color:#d97706; vertical-align:middle;"></i> Alterado por: <strong>${altUsuarioNome}</strong></span>
                ${altDateStr ? `<span style="color:#cbd5e1; margin:0 2px;">•</span><span style="color:#64748b; font-weight:600;"><i data-lucide="clock" style="width:12px; height:12px; vertical-align:middle;"></i> ${altDateStr}</span>` : ''}
            </div>
        `;
    }

    const elUsuario = document.getElementById('viewUsuario');
    if (elUsuario) {
        elUsuario.innerHTML = `
            <div style="display:flex; flex-direction:column; gap:2px;">
                <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
                    <span style="display:inline-flex; align-items:center; gap:4px;"><i data-lucide="user-check" style="width:14px; height:14px; color:#059669; vertical-align:middle;"></i> <strong>${usuarioNome}</strong></span>
                    <span style="color:#cbd5e1; margin:0 4px;">•</span>
                    <span style="color:#475569; font-size:0.82rem; font-weight:600; display:inline-flex; align-items:center; gap:4px;"><i data-lucide="calendar" style="width:13px; height:13px; color:#d97706; vertical-align:middle;"></i> ${regDateStr}</span>
                </div>
                ${alteracaoHtml}
            </div>
        `;
    }

    // Items List
    const itemsList = document.getElementById('viewItemsList');
    itemsList.innerHTML = (c.itens || c.items || []).map((it, idx) => {
        const isS = it.tipo === 'servico';
        const label = isS ? 'S' : 'P';
        const color = isS ? '#d97706' : '#059669';
        
        const cc = (config.centrosCusto || []).find(x => x.id == (it.centroCustoId || it.centro_custo_id));
        const ccName = cc ? cc.nome : 'SEM CENTRO DE CUSTO';

        let linkInfo = '';
        if (it.veiculoId || it.vinculo_veiculo_id) {
            const v = (vehicles || []).find(veh => veh.id == (it.veiculoId || it.vinculo_veiculo_id));
            if (v) linkInfo = `<span class="placa-badge" style="font-size:0.65rem; background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; padding:2px 6px; border-radius:4px; font-weight:700;">🚗 ${v.placa}</span>`;
        } else if (it.pessoa || it.vinculo_pessoa) {
            linkInfo = `<span class="placa-badge" style="font-size:0.65rem; background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; padding:2px 6px; border-radius:4px; font-weight:700;">👤 ${it.pessoa || it.vinculo_pessoa}</span>`;
        }

        const prodIdVal = it.produtoId || it.produto_id || '';
        const isStockLinked = (it.estoque === true || it.estoque === 'true') && !!prodIdVal;
        const stockAction = isStockLinked ? `
            <span class="view-item-stock-badge" onclick="openStockProductDetailsFromCompra('${escapeViewOsHtml(prodIdVal)}')" title="Ver detalhes e histórico deste produto no Estoque">📦 ESTOQUE</span>
            <button type="button" class="btn-subst-view" onclick="openSubstituirProdutoModal('${c.id}', ${idx})" style="padding: 2px 8px; border-radius: 4px; border: 1px solid #93c5fd; background: #ffffff; color: #1d4ed8; font-size: 0.7rem; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 3px; transition: all 0.2s;" title="Substituir produto vinculado no estoque"><i data-lucide="refresh-cw" style="width:11px; height:11px;"></i> Substituir Produto</button>
        ` : '';

        // Maintenance Linkage Details
        const hasMaint = it.maintControl || it.maint_control;
        const itemSrvId = it.servicoId || it.servico_id || '';
        const itemNormDesc = normalizeOsItemText(it.produto);
        let isLinkedToOs = false;
        if (linkedOsNum) {
            if (linkedOsItens.length > 0) {
                isLinkedToOs = linkedOsItens.some(osIt => {
                    if (itemSrvId && osIt.servico_id && String(itemSrvId) === String(osIt.servico_id)) return true;
                    const osNormDesc = normalizeOsItemText(osIt.descricao);
                    if (!itemNormDesc || !osNormDesc) return false;
                    return itemNormDesc === osNormDesc ||
                        (itemNormDesc.length >= 4 && osNormDesc.length >= 4 && (itemNormDesc.includes(osNormDesc) || osNormDesc.includes(itemNormDesc)));
                });
            } else {
                isLinkedToOs = Boolean(hasMaint);
            }
        }
        const osItemBadge = isLinkedToOs
            ? `<span style="color: #4338ca; background: #eef2ff; border: 1px solid #c7d2fe; font-size: 0.7rem; font-weight: 800; padding: 2px 8px; border-radius: 4px; display: inline-flex; align-items: center; gap: 4px;" title="Item vinculado à Ordem de Serviço ${escapeViewOsHtml(linkedOsNum)}">📋 ${escapeViewOsHtml(linkedOsNum)}</span>`
            : '';
        const tId = it.maintTipoId || it.maint_tipo_id;
        const aId = it.maintAcaoId || it.maint_acao_id;
        
        const typeObj = (maintTypes || []).find(t => t.id == tId);
        const actionObj = (maintActions || []).find(a => a.id == aId);
        
        const tipoDesc = typeObj ? typeObj.descricao : null;
        const acaoDesc = actionObj ? actionObj.descricao : null;
        const kmVal = (it.maintKm || it.maint_km) ? (window.formatKM ? window.formatKM(it.maintKm || it.maint_km) : (it.maintKm || it.maint_km) + ' KM') : null;
        
        let controleInfo = null;
        const ctrlType = it.maintControle || it.maint_controle;
        if (ctrlType === 'KM' && (it.maintIntervaloKm || it.maint_intervalo_km)) {
            controleInfo = `A cada ${window.formatKM ? window.formatKM(it.maintIntervaloKm || it.maint_intervalo_km) : (it.maintIntervaloKm || it.maint_intervalo_km)} KM`;
        } else if (ctrlType === 'DATA' && (it.maintIntervaloMeses || it.maint_intervalo_meses)) {
            controleInfo = `A cada ${it.maintIntervaloMeses || it.maint_intervalo_meses} Meses`;
        }
        
        let garantiaInfo = null;
        if (it.maintGarantia || it.maint_garantia) {
            const gMeses = it.maintMesesGarantia || it.maint_meses_garantia;
            garantiaInfo = gMeses ? `${gMeses} Meses` : 'Sim';
        }

        const qtd = parseFloat(it.quantidade || 0);
        const unit = parseFloat(it.valorUnitario || it.valor_unitario || 0);
        const totalItem = (qtd * unit).toLocaleString('pt-BR', {minimumFractionDigits: 2});

        return `
            <div class="view-item-card" style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 1rem 1.2rem; margin-bottom: 0.6rem; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
                <!-- Cabeçalho do Item: Título + Valor -->
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem;">
                    <div style="display: flex; align-items: flex-start; gap: 10px; flex: 1;">
                        <span style="color:${color}; font-weight:900; font-size:0.75rem; border:1px solid ${color}33; width:24px; height:24px; display:inline-flex; align-items:center; justify-content:center; border-radius:6px; background:${color}12; flex-shrink: 0; margin-top: 2px;">${label}</span>
                        <div>
                            <h4 ${isStockLinked ? `class="view-item-stock-title" onclick="openStockProductDetailsFromCompra('${escapeViewOsHtml(prodIdVal)}')" title="Clique para abrir os detalhes do produto no Estoque"` : ''} style="font-weight: 800; font-size: 0.95rem; color: #0f172a; margin: 0 0 0.4rem 0; line-height: 1.3;">${it.produto}</h4>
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
                                    <strong style="color:#92400e;">Obs.:</strong> ${escapeViewOsHtml(it.observacao)}
                                </div>
                            ` : ''}
                        </div>
                    </div>
                    <div style="text-align: right; flex-shrink: 0;">
                        <span style="font-size: 0.65rem; color: #64748b; font-weight: 800; text-transform: uppercase; display: block; margin-bottom: 2px;">Valor Subtotal</span>
                        <span style="font-weight: 900; color: #047857; font-size: 1.15rem; line-height: 1;">R$ ${totalItem}</span>
                    </div>
                </div>

                <!-- Sub-Card de Manutenção Vinculada (se houver) -->
                ${hasMaint ? `
                    <div style="margin-top: 0.8rem; padding: 0.75rem 1rem; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px;">
                        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom: 0.5rem;">
                            <div style="display:flex; align-items:center; gap:6px; font-weight:800; font-size:0.75rem; color:#047857; text-transform: uppercase;">
                                <i data-lucide="wrench" style="width:14px; height:14px; color:#047857;"></i> Manutenção Vinculada
                            </div>
                            ${isLinkedToOs ? `<span style="font-size:0.7rem; font-weight:800; color:#4338ca; background:#eef2ff; border:1px solid #c7d2fe; padding:2px 8px; border-radius:999px;">Vinculado à ${escapeViewOsHtml(linkedOsNum)}</span>` : ''}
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

    // Vales Vinculados (Fechamento)
    const valesVinculadosSection = document.getElementById('viewValesVinculadosSection');
    const valesVinculadosList = document.getElementById('viewValesVinculadosList');
    if (valesVinculadosSection && valesVinculadosList) {
        const valesVinculados = (compras || []).filter(item => item.parentFaturamentoId == c.id);
        if (valesVinculados.length > 0) {
            valesVinculadosSection.style.display = 'block';
            valesVinculadosList.innerHTML = valesVinculados.map(v => {
                const dateStr = v.data ? formatDateBR(v.data) : '-';
                const valStr = parseFloat(v.valorTotal || 0).toLocaleString('pt-BR', {minimumFractionDigits: 2});
                
                let linkInfo = '';
                const firstItem = v.itens?.[0] || v.items?.[0];
                if (firstItem) {
                    if (firstItem.veiculoId) {
                        const veh = (vehicles || []).find(veh => veh.id == firstItem.veiculoId);
                        if (veh) linkInfo += `<span class="placa-badge" style="font-size:0.65rem; background:#ecfdf5; color:#047857; padding:2px 6px; border-radius:4px; font-weight:700;">🚗 ${veh.placa}</span>`;
                    }
                    if (firstItem.pessoa) {
                        linkInfo += `<span class="placa-badge" style="font-size:0.65rem; background:#ecfdf5; color:#047857; padding:2px 6px; border-radius:4px; font-weight:700; margin-left: 4px;">👤 ${firstItem.pessoa}</span>`;
                    }
                    if (firstItem.produto) {
                        linkInfo += `<span style="background:#f1f5f9; border:1px solid #cbd5e1; padding:2px 6px; border-radius:4px; font-size:0.65rem; color: #475569; font-weight:700; margin-left: 4px;">📦 ${firstItem.produto}</span>`;
                    }
                }

                return `
                    <div class="view-item-card" style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 0.8rem 1.2rem; display: flex; justify-content: space-between; align-items: center; cursor: pointer;" onclick="openViewModal('${v.id}')" title="Clique para ver detalhes do vale">
                        <div style="display:flex; align-items:center; gap:12px;">
                            <span style="color:#d97706; font-weight:900; font-size:0.7rem; border:1px solid #f59e0b44; width:22px; height:22px; display:flex; align-items:center; justify-content:center; border-radius:6px; background:#fef3c7;">V</span>
                            <div>
                                <p style="font-weight:700; font-size:0.88rem; color:#0f172a; margin:0;">Vale #${v.numeroNota || 'S/N'}</p>
                                <div style="display:flex; gap:8px; align-items:center; margin-top:3px;">
                                    <p style="font-size:0.7rem; color:#64748b; text-transform:uppercase; margin:0; font-weight:600;">📅 ${dateStr}</p>
                                    ${linkInfo}
                                </div>
                            </div>
                        </div>
                        <div style="text-align: right;">
                            <p style="font-weight:800; color:#d97706; font-size:0.95rem; margin:0;">R$ ${valStr}</p>
                        </div>
                    </div>
                `;
            }).join('');
        } else {
            valesVinculadosSection.style.display = 'none';
        }
    }

    // Adicionais e Descontos
    const adSection = document.getElementById('viewAdicionaisSection');
    const adList = document.getElementById('viewAdicionaisList');
    const allAddsAndDescs = [...(c.adicionais || [])];
    if (c.descontos && c.descontos.length > 0) {
        c.descontos.forEach(d => {
            allAddsAndDescs.push({
                descricao: d.descricao.startsWith('[DESCONTO]') ? d.descricao : `[DESCONTO] ${d.descricao}`,
                valor: -Math.abs(parseFloat(d.valor) || 0)
            });
        });
    }

    if (allAddsAndDescs.length > 0) {
        adSection.style.display = 'block';
        adList.innerHTML = allAddsAndDescs.map(ad => {
            const val = parseFloat(ad.valor) || 0;
            const isDisc = val < 0 || (ad.descricao && ad.descricao.startsWith('[DESCONTO]'));
            const absVal = Math.abs(val);
            const descText = (ad.descricao || '').replace(/^\[DESCONTO\]\s*/, '');
            const color = isDisc ? '#dc2626' : '#2563eb';
            const bg = isDisc ? '#fef2f2' : '#eff6ff';
            const border = isDisc ? '#fecaca' : '#bfdbfe';
            const prefix = isDisc ? '- R$' : '+ R$';
            return `
                <div style="display:flex; justify-content:space-between; background:${bg}; padding:0.6rem 1rem; border-radius:8px; border:1px solid ${border};">
                    <span style="font-size:0.82rem; font-weight:600; color:${color};">${isDisc ? '[DESCONTO] ' : ''}${descText}</span>
                    <span style="font-size:0.82rem; font-weight:800; color:${color};">${prefix} ${absVal.toLocaleString('pt-BR', {minimumFractionDigits: 2})}</span>
                </div>
            `;
        }).join('');
    } else {
        adSection.style.display = 'none';
    }

    // Parcelas
    const parcSection = document.getElementById('viewParcelasSection');
    const parclist = document.getElementById('viewParcelasList');
    
    let parcsToDisplay = c.parcelasData || [];
    if (isParcelado && parcsToDisplay.length === 0 && qtdParc > 1) {
        const totalVal = parseFloat(c.valorTotal || c.valor_total || 0);
        const baseVal = Number((totalVal / qtdParc).toFixed(2));
        let diff = totalVal - (baseVal * qtdParc);
        const originDate = parseDateRobust(c.vencimento || c.data_vencimento || c.data || c.data_emissao) || new Date();
        
        parcsToDisplay = [];
        for (let i = 1; i <= qtdParc; i++) {
            const dueDate = new Date(originDate);
            dueDate.setMonth(dueDate.getMonth() + (i - 1));
            const val = (i === qtdParc) ? Number((baseVal + diff).toFixed(2)) : baseVal;
            parcsToDisplay.push({
                data: dueDate.toISOString().split('T')[0],
                valor: val
            });
        }
    }

    if (parcsToDisplay && parcsToDisplay.length > 0) {
        parcSection.style.display = 'block';
        parclist.innerHTML = parcsToDisplay.map((p, idx) => {
            const dateStr = p.data ? formatDateBR(p.data) : 'N/A';
            const valStr = parseFloat(p.valor || 0).toLocaleString('pt-BR', {minimumFractionDigits: 2});
            return `
                <div class="view-parc-badge" style="background: #ecfdf5; border: 1px solid #a7f3d0; padding: 0.75rem 0.6rem; border-radius: 10px; text-align: center;">
                    <p style="font-size:0.65rem; font-weight: 800; color: #047857; text-transform: uppercase; margin: 0 0 2px 0;">PARCELA ${idx + 1}/${parcsToDisplay.length}</p>
                    <p style="font-weight: 800; font-size: 0.95rem; color: #0f172a; margin: 2px 0;">R$ ${valStr}</p>
                    <p style="font-size: 0.72rem; font-weight: 700; color: #d97706; margin: 2px 0 0 0;">📅 ${dateStr}</p>
                </div>
            `;
        }).join('');
    } else {
        parcSection.style.display = 'none';
    }

    // Obs
    const obsSection = document.getElementById('viewObsSection');
    if (c.observacoes) {
        obsSection.style.display = 'block';
        document.getElementById('viewObservacoes').innerText = c.observacoes;
    } else {
        obsSection.style.display = 'none';
    }

    // Edit Button
    const btnEdit = document.getElementById('btnEditFromView');
    if (btnEdit) {
        const isIntegrada = c.integradoFinanceiro === true || c.integrado_financeiro === true;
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
                openCompraModal(c.id);
            };
        }
    }

    if (window.lucide) lucide.createIcons();
};

window.closeViewModal = () => { document.getElementById('viewCompraModal').classList.remove('active'); };

// ==============================================================================
//  MODAL DETALHES DO PRODUTO DO ESTOQUE DENTRO DE COMPRAS (SEM SAIR DA PÁGINA)
// ==============================================================================
let currentCompraStockProduct = null;

function computeStockRunningSaldos(movements, currentSaldo) {
    const sorted = (movements || []).slice().sort((a, b) => {
        const tA = new Date(a.created_at || a.data || 0).getTime();
        const tB = new Date(b.created_at || b.data || 0).getTime();
        return tB - tA;
    });
    let runningSaldo = Number(currentSaldo) || 0;
    return sorted.map(h => {
        const rowSaldo = runningSaldo;
        const qty = Number(h.quantidade) || 0;
        if (h.tipo === 'ENTRADA' || h.tipo === 'ESTORNO') {
            runningSaldo -= qty;
        } else {
            runningSaldo += qty;
        }
        return { ...h, rowSaldo };
    });
}

window._compraStockHelpers = {
    computeStockRunningSaldos
};

window.closeStockProductDetailsFromCompra = () => {
    const modal = document.getElementById('compraStockProductModal');
    if (modal) modal.classList.remove('active');
    currentCompraStockProduct = null;
};

function populateCompraStockProductModal(item) {
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    setTxt('csp_nome', item.nome || 'PRODUTO');
    setTxt('csp_ref', item.ref || '---');
    setTxt('csp_categoria', item.categoria || 'SEM CATEGORIA');
    setTxt('csp_marca', item.marca || '---');
    setTxt('csp_aplicacao', item.aplicacao || 'Multiveículos (Universal)');
    setTxt('csp_ref_code', item.ref || '---');
    setTxt('csp_data', item.created_at ? new Date(item.created_at).toLocaleDateString('pt-BR') : '---');

    const locParts = [];
    if (item.local_setor) locParts.push(`Set: ${item.local_setor}`);
    if (item.local_rua) locParts.push(`Rua: ${item.local_rua}`);
    if (item.local_prateleira) locParts.push(`Prat: ${item.local_prateleira}`);
    if (item.local_nivel) locParts.push(`Niv: ${item.local_nivel}`);
    if (item.local_gaveta) locParts.push(`Gav: ${item.local_gaveta}`);
    setTxt('csp_localizacao', locParts.length > 0 ? locParts.join(' | ') : 'NÃO DEFINIDA');

    const fmtBRL = (v) => `R$ ${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    setTxt('csp_custo', fmtBRL(item.valor_custo));
    setTxt('csp_venda', fmtBRL(item.valor_venda));

    const unit = item.unidade || 'UN';
    setTxt('csp_saldo_final', `${item.estoque_atual ?? 0} ${unit}`);
    setTxt('csp_unidade_label', unit);

    const qtyInput = document.getElementById('csp_adjust_new_qty');
    if (qtyInput) qtyInput.value = item.estoque_atual ?? 0;
    const reasonInput = document.getElementById('csp_adjust_reason');
    if (reasonInput) reasonInput.value = '';

    const canAjuste = (String(window.currentUserRole || '').toLowerCase() === 'admin') ||
        (typeof canDo === 'function' ? (canDo('estoque_ajuste', 'edit') || canDo('estoque_ajuste', 'add') || canDo('estoque_ajuste', 'view')) : false);
    const adjustForm = document.getElementById('csp_adjust_form');
    if (adjustForm) adjustForm.style.display = canAjuste ? 'block' : 'none';
}

window.openStockProductDetailsFromCompra = async (productId) => {
    if (!productId) return;
    const modal = document.getElementById('compraStockProductModal');
    if (!modal) return;

    const client = window.authClient || supabaseClient;
    let item = null;
    if (client) {
        try {
            const { data, error } = await client.from('estoque').select('*').eq('id', productId).maybeSingle();
            if (!error && data) item = data;
        } catch (err) {
            console.warn('[Compras -> Estoque Modal] Erro ao buscar produto:', err);
        }
    }
    if (!item) {
        item = (inventoryProducts || []).find(p => String(p.id) === String(productId)) || null;
    }
    if (!item) {
        alert('Produto não encontrado no cadastro de Estoque.');
        return;
    }

    currentCompraStockProduct = item;
    populateCompraStockProductModal(item);
    modal.classList.add('active');
    if (window.lucide) lucide.createIcons();

    await loadCompraStockProductHistory(item);
};

async function loadCompraStockProductHistory(item) {
    const tbody = document.getElementById('csp_history_body');
    if (!tbody || !item) return;
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:2rem; color:#64748b; font-weight:600;">Carregando histórico...</td></tr>';

    const client = window.authClient || supabaseClient;
    if (!client) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:2rem; color:#ef4444;">Sem conexão com o banco.</td></tr>';
        return;
    }

    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    try {
        const { data, error } = await client
            .from('estoque_movimentacoes')
            .select('*')
            .eq('item_id', item.id)
            .order('created_at', { ascending: false })
            .order('data', { ascending: false })
            .limit(25);
        if (error) throw error;

        const rows = computeStockRunningSaldos(data || [], item.estoque_atual);
        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:2rem; color:#64748b; font-weight:600;">Nenhuma movimentação registrada.</td></tr>';
            return;
        }

        tbody.innerHTML = rows.map(h => {
            const date = h.data ? new Date(h.data).toLocaleDateString('pt-BR') : '---';
            const isEstorno = h.tipo === 'ESTORNO';
            const isAjuste = !!(h.motivo && String(h.motivo).startsWith('[AJUSTE]'));
            let displayTipo = h.tipo || '---';
            let color = '#10b981';
            if (isAjuste) {
                displayTipo = 'AJUSTE';
                color = '#3b82f6';
            } else if (h.tipo === 'SAIDA') {
                color = '#ef4444';
            } else if (isEstorno) {
                color = '#f59e0b';
            }
            const isCancelled = !!(h.motivo && String(h.motivo).includes('[CANCELADA]'));
            const motivoRaw = String(h.motivo || '---');

            let vendaCodigo = null;
            if (motivoRaw.includes('VENDA:')) {
                const mv = motivoRaw.match(/VENDA:\s*([A-Za-z0-9_-]+)/i);
                if (mv) vendaCodigo = mv[1].trim();
            }
            let compraNumNota = null;
            if (motivoRaw.includes('COMPRA') || motivoRaw.includes('NOTA #') || motivoRaw.includes('NC-') || motivoRaw.includes('SUBSTITUIÇÃO')) {
                const mn = motivoRaw.match(/Nota\s*#([A-Za-z0-9_-]+)/i);
                if (mn) compraNumNota = mn[1].trim();
                else {
                    const mc = motivoRaw.match(/(NC-[A-Za-z0-9_-]+)/i);
                    if (mc) compraNumNota = mc[1].trim();
                }
            }

            let cellContent = '';
            if (isAjuste && !compraNumNota) {
                const reasonClean = esc(motivoRaw.replace('[AJUSTE] ', ''));
                const userEmail = (h.responsavel && String(h.responsavel).includes('@')) ? esc(h.responsavel) : '';
                cellContent = `<div style="font-size:0.74rem; color:#334155; font-weight:600;">${reasonClean}</div>${userEmail ? `<div style="font-size:0.66rem; color:#94a3b8; font-weight:500; margin-top:2px;">por ${userEmail}</div>` : ''}`;
            } else if (vendaCodigo) {
                const parts = motivoRaw.split(' | ');
                const mainPart = esc(parts[0] || '');
                const salePart = esc(parts[1] || `VENDA: ${vendaCodigo}`);
                cellContent = `<div style="font-size:0.74rem; color:#334155; font-weight:600;">${mainPart}</div><div style="margin-top:4px;"><span style="display:inline-flex; align-items:center; gap:4px; color:#059669; background:#ecfdf5; border:1px solid #a7f3d0; padding:2px 8px; border-radius:6px; font-weight:800; font-size:0.7rem;"><i data-lucide="shopping-cart" style="width:11px; height:11px;"></i> ${salePart}</span></div>`;
            } else if (compraNumNota) {
                const parts = motivoRaw.split(' | ');
                const mainPart = esc(parts[0] || '');
                const fornPart = parts[1] ? `<div style="color:#059669; font-weight:700; font-size:0.7rem; margin-top:4px; line-height:1.2;">${esc(parts[1])}</div>` : '';
                cellContent = `<div><span style="display:inline-flex; align-items:center; gap:5px; color:#0284c7; background:#f0f9ff; border:1px solid #bae6fd; padding:3px 8px; border-radius:6px; font-weight:800; font-size:0.7rem;"><i data-lucide="file-text" style="width:11px; height:11px; color:#0284c7;"></i> ${mainPart}</span></div>${fornPart}`;
            } else {
                const parts = motivoRaw.split(' | ');
                cellContent = parts.length > 1
                    ? `${esc(parts[0])}<br><span style="color:#059669; font-weight:700;">${esc(parts.slice(1).join(' | '))}</span>`
                    : esc(motivoRaw);
            }

            return `
                <tr>
                    <td style="color:#475569; font-size:0.73rem; font-weight:700; padding:0.44rem 0.45rem; border-bottom:1px solid #f1f5f9; white-space:nowrap;">${date}</td>
                    <td style="padding:0.44rem 0.45rem; border-bottom:1px solid #f1f5f9; white-space:nowrap;"><span style="color:${isCancelled ? '#9ca3af' : color}; font-weight:800; font-size:0.68rem; ${isCancelled ? 'text-decoration:line-through;' : ''}">${esc(displayTipo)}</span></td>
                    <td style="font-weight:800; font-size:0.78rem; color:#0f172a; text-align:center; padding:0.44rem 0.45rem; border-bottom:1px solid #f1f5f9; white-space:nowrap; ${isCancelled ? 'text-decoration:line-through; opacity:0.5;' : ''}">${Math.round(Number(h.quantidade) || 0)}</td>
                    <td style="font-weight:900; color:#059669; text-align:center; font-size:0.8rem; padding:0.44rem 0.45rem; border-bottom:1px solid #f1f5f9; white-space:nowrap;">${Math.round(Number(h.rowSaldo) || 0)}</td>
                    <td style="color:#0f172a; font-weight:700; font-size:0.73rem; text-align:right; padding:0.44rem 0.45rem; border-bottom:1px solid #f1f5f9; white-space:nowrap; ${isCancelled ? 'text-decoration:line-through;' : ''}">R$ ${(parseFloat(h.valor_unitario) || 0).toFixed(2)}</td>
                    <td style="font-size:0.72rem; color:${isCancelled ? '#ef4444' : '#475569'}; padding:0.44rem 0.45rem; border-bottom:1px solid #f1f5f9;">${cellContent}</td>
                </tr>
            `;
        }).join('');
        if (window.lucide) lucide.createIcons();
    } catch (err) {
        console.error('[Compras -> Estoque Modal] Erro ao carregar histórico:', err);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:2rem; color:#ef4444;">Erro ao carregar histórico.</td></tr>';
    }
}

window.saveCompraStockQuickAdjustment = async () => {
    const canAjuste = (String(window.currentUserRole || '').toLowerCase() === 'admin') ||
        (typeof canDo === 'function' ? (canDo('estoque_ajuste', 'edit') || canDo('estoque_ajuste', 'add') || canDo('estoque_ajuste', 'view')) : false);
    if (!canAjuste) {
        alert('Você não possui permissão para ajustar saldo / inventário de estoque.');
        return;
    }
    const item = currentCompraStockProduct;
    if (!item) return;

    const newQty = parseFloat(document.getElementById('csp_adjust_new_qty')?.value);
    const reason = (document.getElementById('csp_adjust_reason')?.value || '').trim();
    if (isNaN(newQty)) {
        alert('Por favor, informe um saldo válido.');
        return;
    }
    if (!reason) {
        alert('Por favor, informe o MOTIVO do ajuste de estoque.');
        return;
    }
    const prevQty = Number(item.estoque_atual) || 0;
    const diff = newQty - prevQty;
    if (diff === 0) {
        alert('O novo saldo é igual ao atual. Nenhuma alteração necessária.');
        return;
    }

    const dbTipo = diff > 0 ? 'ENTRADA' : 'SAIDA';
    const userEmail = (window.currentUser?.email || window.currentUserAccess?.email || localStorage.getItem('user_email') || 'operador@frotalink.com').toLowerCase();
    const btn = document.getElementById('btnCspSaveAdjust');
    if (btn) btn.disabled = true;

    const client = window.authClient || supabaseClient;
    try {
        const movementObj = {
            item_id: item.id,
            tipo: dbTipo,
            quantidade: Math.abs(diff),
            motivo: `[AJUSTE] ${reason}`,
            responsavel: userEmail,
            valor_unitario: Number(item.valor_custo) || 0,
            data: new Date().toISOString(),
            empresa_id: window.currentEmpresaId || null,
            ...(dbTipo === 'SAIDA' ? { plano_contas_codigo: '04.018.0091', plano_contas_nome: 'SAIDAS DE ESTOQUE' } : {})
        };

        const { error: moveError } = await client.from('estoque_movimentacoes').insert([movementObj]);
        if (moveError) throw moveError;

        const { error: itemError } = await client.from('estoque').update({ estoque_atual: newQty }).eq('id', item.id);
        if (itemError) throw itemError;

        item.estoque_atual = newQty;
        [inventoryProducts, config.produtos].forEach(list => {
            const mem = (list || []).find(p => String(p.id) === String(item.id));
            if (mem) mem.estoque_atual = newQty;
        });

        if (typeof window.registrarLog === 'function') {
            window.registrarLog('estoque', 'AJUSTE', `Ajuste manual via Compras no item ${item.nome}: ${prevQty} → ${newQty} (${reason})`);
        }

        populateCompraStockProductModal(item);
        await loadCompraStockProductHistory(item);
        alert('Ajuste de inventário salvo com sucesso!');
    } catch (err) {
        console.error('[Compras -> Estoque Modal] Erro no ajuste:', err);
        alert('Erro ao salvar ajuste de inventário: ' + (err.message || err));
    } finally {
        if (btn) btn.disabled = false;
    }
};

window.closeCompraModal = () => { 
    document.getElementById('compraModal').classList.remove('active'); 
    editId = null; 
    const editIdHidden = document.getElementById('compraEditId');
    if (editIdHidden) editIdHidden.value = '';
    window.compraHasDuplicate = false;
    const alertEl = document.getElementById('dupNotaAlert');
    if (alertEl) alertEl.style.display = 'none';
    prevEditedCompraOsId = null;
    resetCompraOsUI();
    const inputNota = document.getElementById('numNota');
    if (inputNota) {
        inputNota.style.borderColor = '';
        inputNota.style.background = '';
    }
    applyStockItemLock(false);
};

window.closeFornecedorModal = () => {
    document.getElementById('fornecedorModal').classList.remove('active');
    if (isCompraModalOpen()) {
        restoreFocusInsideCompraModal(document.getElementById('fornecedorSearch') || window._compraReturnFocusEl);
    }
};

function applyStockItemLock(isLocked) {
    window.currentCompraStockLocked = !!isLocked;
    const existingBanner = document.getElementById('stockLockedBanner');
    if (existingBanner) existingBanner.remove();

    const addBtn = document.querySelector('.btn-add-item');
    const itemsContainer = document.getElementById('itemsContainer');

    // O botão de adicionar novos itens deve permanecer SEMPRE visível e acessível
    if (addBtn) {
        addBtn.style.display = '';
        addBtn.style.pointerEvents = 'auto';
        addBtn.disabled = false;
    }

    if (isLocked) {
        const banner = document.createElement('div');
        banner.id = 'stockLockedBanner';
        banner.style = "display: flex; align-items: flex-start; gap: 0.85rem; background: #eff6ff; border: 1px solid #93c5fd; color: #1e293b; padding: 0.9rem 1.1rem; border-radius: 10px; margin-bottom: 1rem; font-size: 0.84rem; line-height: 1.5; box-shadow: 0 2px 6px rgba(0,0,0,0.04);";
        banner.innerHTML = `
            <div style="background: #dbeafe; padding: 0.45rem; border-radius: 8px; display: flex; align-items: center; justify-content: center; margin-top: 2px;">
                <i data-lucide="shield-check" style="width: 22px; height: 22px; color: #1d4ed8;"></i>
            </div>
            <div style="flex: 1;">
                <div style="font-weight: 700; color: #1e3a8a; font-size: 0.92rem; margin-bottom: 0.25rem;">
                    Itens Anteriores Vinculados ao Estoque (Edição Protegida)
                </div>
                <div style="color: #334155; font-size: 0.82rem;">
                    Os itens originais desta nota já deram entrada no módulo de estoque. Para assegurar a consistência dos saldos, a alteração direta dos itens anteriores está bloqueada. Você pode adicionar <strong>novos itens</strong> à nota livremente pelo botão <u>"Adicionar Novo Item"</u> abaixo.
                    <span style="color: #1d4ed8; font-weight: 700; display: block; margin-top: 0.25rem;">
                        💡 <strong>Vinculou o produto errado em um item anterior?</strong> Utilize o botão <u>"Substituir Produto Vinculado"</u> na linha correspondente com PIN de segurança.
                    </span>
                </div>
            </div>
        `;
        if (itemsContainer && itemsContainer.parentElement) {
            itemsContainer.parentElement.insertBefore(banner, itemsContainer);
        }

        const rows = document.querySelectorAll('.item-row');
        rows.forEach((row, idx) => {
            // Se for uma linha adicionada posteriormente durante a edição, ela não é bloqueada
            if (row.dataset.isOriginal !== 'true') return;

            row.style.background = '#f8fafc';
            row.style.borderColor = '#cbd5e1';
            row.style.opacity = '1';
            
            const interactives = row.querySelectorAll('input, select, button, .stock-toggle');
            // Campos de qtd, valor unit e valor venda permanecem editáveis mesmo em modo protegido
            const EDITABLE_CLASSES = ['item-qtd', 'item-unit', 'item-venda'];
            interactives.forEach(el => {
                if (el.classList.contains('btn-substituir-produto')) return;
                // Permite edição dos campos financeiros (qty, unit, venda) mesmo com estoque bloqueado
                const isEditable = EDITABLE_CLASSES.some(cls => el.classList.contains(cls));
                if (isEditable) {
                    el.readOnly = false;
                    el.style.pointerEvents = 'auto';
                    el.style.color = '';
                    el.style.webkitTextFillColor = '';
                    el.style.background = '';
                    el.style.fontWeight = '700';
                    el.style.opacity = '1';
                    el.style.borderColor = '';
                    el.style.cursor = '';
                    return;
                }
                el.style.pointerEvents = 'none';
                if (el.tagName === 'INPUT') {
                    el.readOnly = true;
                    el.style.color = '#0f172a';
                    el.style.webkitTextFillColor = '#0f172a';
                    el.style.background = '#ffffff';
                    el.style.fontWeight = '600';
                    el.style.opacity = '1';
                    el.style.borderColor = '#cbd5e1';
                    el.style.cursor = 'default';
                } else if (el.tagName === 'SELECT') {
                    el.disabled = true;
                    el.style.color = '#0f172a';
                    el.style.webkitTextFillColor = '#0f172a';
                    el.style.background = '#ffffff';
                    el.style.fontWeight = '600';
                    el.style.opacity = '1';
                    el.style.borderColor = '#cbd5e1';
                    el.style.cursor = 'default';
                } else if (el.tagName === 'BUTTON') {
                    el.disabled = true;
                    if (el.classList.contains('type-btn')) {
                        el.style.opacity = '1';
                    }
                }
            });

            row.querySelectorAll('label, span').forEach(lbl => { lbl.style.opacity = '1'; });

            const removeBtn = row.querySelector('.btn-remove');
            if (removeBtn) removeBtn.style.display = 'none';

            const actionsGroup = row.querySelector('.product-actions-group');
            if (actionsGroup) actionsGroup.style.display = 'none';

            // Injeta botão de substituição caso seja item de estoque
            const hiddenProdInput = row.querySelector('.item-produto');
            const stockToggle = row.querySelector('.stock-toggle');
            const isStockLinked = (stockToggle && stockToggle.classList.contains('active')) && hiddenProdInput && hiddenProdInput.value;
            
            let substBtnWrapper = row.querySelector('.subst-btn-wrapper');
            if (isStockLinked && editId) {
                if (!substBtnWrapper) {
                    substBtnWrapper = document.createElement('div');
                    substBtnWrapper.className = 'subst-btn-wrapper';
                    substBtnWrapper.style = "margin-top: 0.65rem; padding-top: 0.65rem; border-top: 1px dashed #cbd5e1; display: flex; justify-content: flex-end; align-items: center; gap: 0.75rem; pointer-events: auto !important;";
                    substBtnWrapper.innerHTML = `
                        <span style="font-size: 0.75rem; color: #64748b; font-weight: 600;">Produto incorreto nesta nota?</span>
                        <button type="button" class="btn-substituir-produto" onclick="openSubstituirProdutoModal('${editId}', ${idx})" style="padding: 0.45rem 1rem; border-radius: 8px; border: 1px solid #3b82f6; background: #2563eb; color: #ffffff; font-size: 0.76rem; font-weight: 800; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; box-shadow: 0 2px 5px rgba(37,99,235,0.25); pointer-events: auto !important; transition: all 0.2s;">
                            <i data-lucide="refresh-cw" style="width: 14px; height: 14px;"></i> Substituir Produto Vinculado
                        </button>
                    `;
                    row.appendChild(substBtnWrapper);
                }
            } else if (substBtnWrapper) {
                substBtnWrapper.remove();
            }
        });

        if (window.lucide) lucide.createIcons();
    } else {
        if (addBtn) addBtn.style.display = '';

        const rows = document.querySelectorAll('.item-row');
        rows.forEach(row => {
            const substBtnWrapper = row.querySelector('.subst-btn-wrapper');
            if (substBtnWrapper) substBtnWrapper.remove();

            row.style.background = '';
            row.style.borderColor = '';
            row.style.opacity = '';

            const interactives = row.querySelectorAll('input, select, button, .stock-toggle');
            interactives.forEach(el => {
                el.style.pointerEvents = '';
                if (el.tagName === 'INPUT') {
                    el.readOnly = false;
                    el.style.color = '';
                    el.style.webkitTextFillColor = '';
                    el.style.background = '';
                    el.style.fontWeight = '';
                    el.style.opacity = '';
                    el.style.borderColor = '';
                    el.style.cursor = '';
                } else if (el.tagName === 'SELECT') {
                    el.disabled = false;
                    el.style.color = '';
                    el.style.webkitTextFillColor = '';
                    el.style.background = '';
                    el.style.fontWeight = '';
                    el.style.opacity = '';
                    el.style.borderColor = '';
                    el.style.cursor = '';
                } else if (el.tagName === 'BUTTON') {
                    el.disabled = false;
                }
            });

            const removeBtn = row.querySelector('.btn-remove');
            if (removeBtn) removeBtn.style.display = '';

            const actionsGroup = row.querySelector('.product-actions-group');
            if (actionsGroup) {
                const typeBtn = row.querySelector('.type-btn.active');
                const isServico = typeBtn?.innerText.trim().toUpperCase() === 'SERVIÇO';
                actionsGroup.style.display = isServico ? 'none' : 'flex';
            }
        });
    }
}

function populateModal(c) {
    document.getElementById('labelCodUnico').innerText = 'COD: ' + c.id;
    document.getElementById('labelCodUnico').dataset.value = c.id;
    document.getElementById('dataCompra').value = c.data;
    document.getElementById('numNota').value = c.numeroNota;
    document.getElementById('especieId').value = c.especieId || '';
    document.getElementById('categoriaId').value = c.categoriaId || '';
    const cat = (config.categorias || []).find(x => x.id == c.categoriaId);
    document.getElementById('categoriaSearch').value = cat ? ((cat.codigo ? `${cat.codigo} - ` : '') + cat.nome) : '';
    document.getElementById('fornecedorId').value = c.fornecedorId;
    const forn = (config.fornecedores || []).find(f => f.id == c.fornecedorId);
    document.getElementById('fornecedorSearch').value = forn ? forn.nome : '';
    document.getElementById('tipoPgtoId').value = c.formaPgtoId || '';
    document.getElementById('vencimentoNota').value = c.vencimento || '';

    const itns = c.items || c.itens || [];
    if (itns.length > 0) itns.forEach((it, idx) => addItemRow(it, false, idx));
    else addItemRow(null, false, 0);

    if (c.adicionais?.length > 0) {
        c.adicionais.forEach(ad => {
            const val = parseFloat(ad.valor) || 0;
            const isDisc = val < 0 || (ad.descricao && ad.descricao.startsWith('[DESCONTO]'));
            if (isDisc) {
                if (!c.descontos || c.descontos.length === 0) {
                    addDescontoRow({
                        descricao: ad.descricao ? ad.descricao.replace(/^\[DESCONTO\]\s*/, '') : '',
                        valor: Math.abs(val)
                    });
                }
            } else {
                addAdditionalRow({
                    descricao: ad.descricao || '',
                    valor: Math.abs(val)
                });
            }
        });
    }
    if (c.descontos?.length > 0) {
        c.descontos.forEach(d => {
            addDescontoRow({
                descricao: d.descricao ? d.descricao.replace(/^\[DESCONTO\]\s*/, '') : '',
                valor: Math.abs(parseFloat(d.valor) || 0)
            });
        });
    }

    if (c.financeiro) {
        const toggle = document.getElementById('toggleParcelas');
        toggle.classList.add('active');
        document.getElementById('parcelasSection').style.display = 'block';
        document.getElementById('qtdParcelas').value = c.qtdParcelas || 1;
        document.getElementById('qtdParcWrapper').style.opacity = '1';
        document.getElementById('qtdParcWrapper').style.pointerEvents = 'auto';
        if (document.getElementById('prazoParcWrapper')) {
            document.getElementById('prazoParcWrapper').style.opacity = '1';
            document.getElementById('prazoParcWrapper').style.pointerEvents = 'auto';
        }
        if (document.getElementById('prazoParcelas')) {
            document.getElementById('prazoParcelas').value = c.prazoParcelas || 30;
        }

        // Anular e desabilitar vencimento principal se for parcelado
        const vInput = document.getElementById('vencimentoNota');
        vInput.value = '';
        vInput.disabled = true;
        if (vInput.parentElement) vInput.parentElement.style.opacity = '0.5';

        (c.parcelasData || []).forEach((p, idx) => {
            const container = document.getElementById('parcelasContainer');
            const row = document.createElement('div');
            row.className = 'parcela-row';
            row.style = "display: grid; grid-template-columns: 100px 1fr 1fr 30px; gap: 1.5rem; align-items: center; margin-bottom: 0.8rem; background: rgba(0, 0, 0, 0.2); padding: 0.8rem; border-radius: 10px;";
            row.innerHTML = `<div style="font-weight: 700; color: var(--primary)">Parcela ${idx + 1}</div><input type="date" class="parc-date compra-input" value="${p.data}" onchange="window.onCompraParcelaDateChange(${idx + 1})" oninput="window.onCompraParcelaDateChange(${idx + 1})"><input type="number" step="0.01" class="parc-val compra-input" value="${(parseFloat(p.valor) || 0).toFixed(2)}" oninput="window.onCompraInstallmentValueChange(${idx})" onchange="window.onCompraInstallmentValueChange(${idx})"><i data-lucide="info" style="width:14px; opacity: 0.5"></i>`;
            container.appendChild(row);
        });
    }

    const hasLinkedStock = (c.items || c.itens || []).some(it => (it.estoque === true || it.estoque === 'true') && it.produtoId);
    applyStockItemLock(hasLinkedStock);

    prevEditedCompraOsId = c.manutencao_os_id || null;
    refreshCompraOsPanelForFornecedor(c.fornecedorId, c.manutencao_os_id || '');
    updateCompraOsValidationAndSuggestion();
}

function addItemRow(data = {}, shouldFocus = true, itemIndex = null) {
    if (!data) data = {};
    const container = document.getElementById('itemsContainer');
    const rowId = 'row_' + Date.now() + Math.random().toString(36).substr(2, 5);
    
    const isPessoa = !!data.pessoa;
    const selectedVeh = vehicles.find(v => v.id == data.veiculoId) || null;
    const vehDisplay = selectedVeh ? selectedVeh.placa : '';

    const row = document.createElement('div');
    row.className = 'item-row';
    row.id = rowId;
    if (itemIndex !== null && itemIndex !== undefined) {
        row.dataset.itemIndex = itemIndex;
        row.dataset.isOriginal = "true";
    }

    const selectedProd = inventoryProducts.find(p => p.id == data.produtoId) || null;
    let prodDisplay = selectedProd ? `${selectedProd.nome} (${selectedProd.marca || ''})` : (data.produto || '');

    row.innerHTML = `
        <div class="item-type-toggle" style="display:flex; align-items:center; margin-bottom:0.8rem; background:rgba(0,0,0,0.2); width:fit-content; border-radius:8px; padding:0.2rem; gap:0.2rem;">
            <button type="button" class="type-btn ${data.tipo === 'servico' ? '' : 'active'}" data-item-type="peca" onclick="setItemType(this, 'peca')" onkeydown="handleItemTypeBtnKeydown(event, this)" style="padding:0.4rem 1rem; border-radius:6px; border:none; font-size:0.65rem; font-weight:800; cursor:pointer; background:${data.tipo === 'servico' ? 'transparent' : 'var(--primary)'}; color:${data.tipo === 'servico' ? 'var(--text-muted)' : '#fff'}">PEÇA</button>
            <button type="button" class="type-btn ${data.tipo === 'servico' ? 'active' : ''}" data-item-type="servico" onclick="setItemType(this, 'servico')" onkeydown="handleItemTypeBtnKeydown(event, this)" style="padding:0.4rem 1rem; border-radius:6px; border:none; font-size:0.65rem; font-weight:800; cursor:pointer; background:${data.tipo === 'servico' ? 'var(--primary)' : 'transparent'}; color:${data.tipo === 'servico' ? '#fff' : 'var(--text-muted)'}">SERVIÇO</button>
            <input type="hidden" class="item-os-item-id" value="${data.osItemId || ''}">
        </div>${data.osItemId ? `<span class="os-item-linked-badge" title="Item vinculado à Ordem de Serviço — será marcado como FATURADO ao salvar esta nota">Vinculado à O.S.</span>` : ''}
        <div class="item-line-1">
            <div style="display:flex; gap:0.5rem; flex:3; min-width:0;">
                <!-- Peça View -->
                <div class="autocomplete-wrapper peca-input-group" style="flex:1; display:${data.tipo === 'servico' ? 'none' : 'block'}">
                    <i data-lucide="search" class="search-icon-inside"></i>
                    <input type="text" class="item-produto-search compra-input" placeholder="Buscar peça no estoque..." value="${prodDisplay}" oninput="handleProductSearch(this); window.autoDetectRowPneu(this.closest('.item-row')); window.checkSimilarRecentItem(this.closest('.item-row'))" onfocus="handleProductSearch(this)" onkeydown="handleAutocompleteKeydown(event, this)" autocomplete="off">
                    <input type="hidden" class="item-produto" value="${data.produtoId || ''}">
                    <div class="autocomplete-results"></div>
                </div>
                <!-- Serviço View -->
                <div class="servico-input-group autocomplete-wrapper" style="flex:1; display:${data.tipo === 'servico' ? 'block' : 'none'}; position:relative;">
                    <input type="text" class="item-servico-desc compra-input" placeholder="Descrição do serviço ou despesa..." style="width:100%" value="${data.produto || ''}" data-servico-id="${data.servicoId || data.servico_id || ''}" autocomplete="off" oninput="handleServicoDescSearch(this); window.checkSimilarRecentItem(this.closest('.item-row'))" onfocus="handleServicoDescSearch(this)" onkeydown="handleAutocompleteKeydown(event, this)">
                    <input type="hidden" class="item-servico-id" value="${data.servicoId || data.servico_id || ''}">
                    <div class="autocomplete-results"></div>
                </div>
                
                <div class="product-actions-group" style="display:${data.tipo === 'servico' ? 'none' : 'flex'}; gap:0.3rem;">
                    <button type="button" class="btn-plus" onclick="refreshInventoryProducts(this)" title="Recarregar produtos"><i data-lucide="refresh-cw" style="width:14px;"></i></button>
                    <button type="button" class="btn-plus" onclick="window.open('estoque.html')" title="Cadastrar novo produto"><i data-lucide="external-link" style="width:14px;"></i></button>
                </div>
                <div class="servico-actions-group" style="display:${data.tipo === 'servico' ? 'flex' : 'none'}; gap:0.3rem;">
                    <button type="button" class="btn-plus" onclick="quickAdd('servicos', this)" title="Cadastrar novo serviço"><i data-lucide="plus" style="width:14px;"></i></button>
                </div>
            </div>
            <input type="number" class="item-qtd compra-input" placeholder="QTD" value="${data.quantidade || ''}" oninput="updateRowTotal(this)" style="text-align:center">
            <input type="number" class="item-unit compra-input" placeholder="VALOR UNIT." step="0.01" value="${data.valorUnitario || ''}" oninput="updateRowTotal(this)">
            <input type="text" class="item-total-row compra-input" placeholder="TOTAL" readonly tabindex="-1" style="background:rgba(255,255,255,0.05); font-weight:bold; color:#818cf8; text-align:right;">
            <button type="button" class="btn-remove" tabindex="-1" onclick="document.getElementById('${rowId}').remove(); calculateTotal();" title="Excluir Item">
                <i data-lucide="trash-2" style="width:16px;"></i>
            </button>
        </div>
        <div class="item-obs-row" style="margin:0.5rem 0 0.65rem 0;">
            <input type="text" class="item-observacao compra-input" placeholder="Observação do item (opcional — ex: Nº O.S., protocolo, detalhe do serviço/peça...)" value="${escapeCompraOsHtml(data.observacao || '')}" style="width:100%; height:34px; font-size:0.75rem; background:rgba(15,23,42,0.03);">
        </div>
        <div class="item-line-2">
            <div class="input-group estoque-toggle-wrapper" style="flex-direction:row; align-items:center; gap:1rem; display:${data.tipo === 'servico' ? 'none' : 'flex'}">
                <label style="font-size:0.7rem; color:var(--text-muted);">Estoque?</label>
                <div class="switch-wrap">
                    <div class="stock-toggle ${data.estoque ? 'active' : ''}" tabindex="0" onclick="toggleRowStock(this)" onkeydown="if(event.key === ' ' || event.key === 'Enter') { event.preventDefault(); toggleRowStock(this); }"></div>
                    <span style="font-size:0.6rem; font-weight:700; color:var(--text-muted);">${data.estoque ? 'SIM' : 'NÃO'}</span>
                </div>
            </div>
            <div class="input-group pneu-toggle-wrapper" style="flex-direction:row; align-items:center; gap:0.6rem; display:${data.tipo === 'servico' ? 'none' : 'flex'}" title="Ao salvar a nota, gera um ID sequencial (PN-XXXX) para cada unidade comprada no Controle de Pneus">
                <label style="font-size:0.7rem; color:#0d9488; font-weight:700; white-space:nowrap;">Gerar Pneus?</label>
                <div class="switch-wrap">
                    <div class="stock-toggle pneu-generate-toggle ${data.gerarPneus ? 'active' : ''}" ${data.gerarPneus ? 'data-manual-pneu="1"' : ''} tabindex="0" onclick="toggleRowPneu(this)" onkeydown="if(event.key === ' ' || event.key === 'Enter') { event.preventDefault(); toggleRowPneu(this); }"></div>
                    <span style="font-size:0.6rem; font-weight:700; color:var(--text-muted);">${data.gerarPneus ? 'SIM' : 'NÃO'}</span>
                </div>
            </div>
            <div class="item-venda-section" style="display:${data.estoque ? 'flex' : 'none'}; flex-direction:row; align-items:center; gap:0.8rem; flex:1;">
                <label style="font-size:0.7rem; color:#10b981; font-weight:700; white-space:nowrap;">VALOR VENDA:</label>
                <input type="number" class="item-venda compra-input" step="0.01" placeholder="0,00" oninput="this.dataset.manualVenda='1'; this.dataset.autoSync='0';" style="height:36px; border-color:#10b98144; color:#10b981; font-weight:700;" value="${data.valorVenda || ''}">
            </div>
            <div class="input-group" style="flex:1; min-width:180px;">
                <div class="input-with-btn">
                    <select class="item-cc compra-input" onchange="handleItemCcChange(this)" style="font-size:0.75rem; height:36px; width:100%;">
                        <option value="">Centro de Custo...</option>
                        ${config.centrosCusto.filter(cc => !!cc.parentId).sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR')).map(cc => `<option value="${cc.id}" ${data.centroCustoId === cc.id ? 'selected' : ''}>${cc.nome}</option>`).join('')}
                    </select>
                    <button type="button" class="btn-plus" onclick="quickAdd('custo', this)" style="width:32px; height:32px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:var(--text-muted);" title="Adicionar Centro de Custo"><i data-lucide="plus" style="width:14px;"></i></button>
                </div>
            </div>
        </div>

        <div class="item-line-3" style="display:${(!data.estoque || data.tipo === 'servico') ? 'grid' : 'none'};">
            <div class="item-vinculo-section" style="flex-direction:row; align-items:center; gap:1.5rem; flex:2; display:${data.estoque ? 'none' : 'flex'}">
                <label style="font-size:0.7rem; color:var(--text-muted); min-width:60px;">Vincular a:</label>
                <div class="vinculo-btns">
                    <button type="button" class="btn-vinculo ${!isPessoa ? '' : 'inactive'}" onclick="setLinkType(this, 'veiculo')"><i data-lucide="truck" style="width:14px;"></i></button>
                    <button type="button" class="btn-vinculo ${isPessoa ? '' : 'inactive'}" onclick="setLinkType(this, 'pessoa')"><i data-lucide="user-plus" style="width:14px;"></i></button>
                </div>
                <div class="autocomplete-wrapper item-veiculo-wrapper" style="flex:1; ${isPessoa ? 'display:none' : ''}">
                    <input type="text" class="item-veiculo-search compra-input" placeholder="Buscar placa..." value="${vehDisplay}" oninput="handleVehicleSearch(this); window.checkSimilarRecentItem(this.closest('.item-row'))" onfocus="handleVehicleSearch(this)" onkeydown="handleAutocompleteKeydown(event, this)" autocomplete="off">
                    <input type="hidden" class="item-veiculo" value="${data.veiculoId || ''}">
                    <div class="autocomplete-results"></div>
                </div>
                <div class="autocomplete-wrapper item-pessoa-wrapper" style="flex:1; ${isPessoa ? '' : 'display:none'}">
                    <input type="text" class="item-pessoa compra-input" placeholder="Nome da Pessoa" value="${data.pessoa || ''}" oninput="handleDriverSearch(this)" onfocus="handleDriverSearch(this)" onkeydown="handleAutocompleteKeydown(event, this)" autocomplete="off">
                    <div class="autocomplete-results"></div>
                </div>
            </div>
            
            <div class="maint-toggle-wrapper" style="display:${(data.tipo === 'servico' || (data.tipo !== 'servico' && !data.estoque)) ? 'flex' : 'none'}; align-items:center; gap:0.8rem;">
                <label style="font-size:0.7rem; color:var(--text-muted);">Controlar Manutenção?</label>
                <div class="switch-wrap">
                    <div class="stock-toggle maint-control-toggle ${data.maintControl ? 'active' : ''}" tabindex="0" onclick="toggleMaintControl(this)" onkeydown="if(event.key === ' ' || event.key === 'Enter') { event.preventDefault(); toggleMaintControl(this); }"></div>
                    <span style="font-size:0.6rem; font-weight:700; color:var(--text-muted);">${data.maintControl ? 'SIM' : 'NÃO'}</span>
                </div>
            </div>
        </div>

        <!-- PAINEL DE MANUTENÇÃO (Similar ao módulo de Manutenção) -->
        <div class="maint-details-panel" style="display:${data.maintControl ? 'grid' : 'none'}; grid-template-columns: 1.5fr 1fr 1fr 1fr; gap: 1rem; margin-top: 1.2rem; padding: 1.2rem; background: rgba(0,0,0,0.25); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; animation: fadeIn 0.3s ease;">
            <div class="input-group">
                <label style="font-size:0.6rem;">Tipo de Manutenção</label>
                <select class="maint-tipo-id compra-input" style="font-size:0.75rem;">
                    <option value="">Selecione...</option>
                    ${maintTypes.map(t => `<option value="${t.id}" ${data.maintTipoId === t.id ? 'selected' : ''}>${t.descricao}</option>`).join('')}
                </select>
            </div>
            <div class="input-group">
                <label style="font-size:0.6rem;">Ação / Categoria</label>
                <select class="maint-acao-id compra-input" style="font-size:0.75rem;">
                    <option value="">Selecione...</option>
                    ${maintActions.map(a => `<option value="${a.id}" ${data.maintAcaoId === a.id ? 'selected' : ''}>${a.descricao}</option>`).join('')}
                </select>
            </div>
            <div class="input-group">
                <label style="font-size:0.6rem;">KM Atual</label>
                <input type="text" class="maint-km compra-input" placeholder="Ex: 105.000" value="${window.formatKM ? window.formatKM(data.maintKm) : (data.maintKm || '')}" style="font-size:0.75rem;">
            </div>
            <div class="input-group">
                <label style="font-size:0.6rem;">Controle de Troca</label>
                <select class="maint-controle-troca compra-input" style="font-size:0.75rem;" onchange="handleMaintControleChange(this)">
                    <option value="NENHUMA" ${data.maintControle === 'NENHUMA' ? 'selected' : ''}>NÃO CONTROLA</option>
                    <option value="KM" ${data.maintControle === 'KM' ? 'selected' : ''}>POR KM</option>
                    <option value="DATA" ${data.maintControle === 'DATA' ? 'selected' : ''}>POR DATA</option>
                </select>
            </div>

            <!-- Campos Condicionais de Troca -->
            <div class="maint-km-extra" style="display:${data.maintControle === 'KM' ? 'block' : 'none'};">
                <label style="font-size:0.6rem;">Intervalo KM</label>
                <input type="text" class="maint-intervalo-km compra-input" placeholder="Ex: 10.000" value="${window.formatKM ? window.formatKM(data.maintIntervaloKm) : (data.maintIntervaloKm || '')}" style="font-size:0.75rem;">
            </div>
            <div class="maint-data-extra" style="display:${data.maintControle === 'DATA' ? 'block' : 'none'};">
                <label style="font-size:0.6rem;">Meses de Intervalo</label>
                <input type="number" class="maint-intervalo-meses compra-input" placeholder="Ex: 6" value="${data.maintIntervaloMeses || ''}" style="font-size:0.75rem;">
            </div>

            <div class="input-group">
                <label style="font-size:0.6rem;">Garantia?</label>
                <select class="maint-possui-garantia compra-input" style="font-size:0.75rem;" onchange="handleMaintGarantiaChange(this)">
                    <option value="false" ${!data.maintGarantia ? 'selected' : ''}>NÃO</option>
                    <option value="true" ${data.maintGarantia ? 'selected' : ''}>SIM</option>
                </select>
            </div>
            <div class="maint-garantia-extra" style="display:${data.maintGarantia ? 'block' : 'none'};">
                <label style="font-size:0.6rem;">Meses Garantia</label>
                <input type="number" class="maint-meses-garantia compra-input" placeholder="Ex: 3" value="${data.maintMesesGarantia || ''}" style="font-size:0.75rem;">
            </div>
        </div>
        <div class="item-warning-alert" style="display:none; color:#f59e0b; font-size:0.75rem; font-weight:700; margin-top:0.8rem; padding: 0.8rem; background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.15); border-radius: 10px; align-items: center; gap: 0.5rem;">
            <i data-lucide="alert-triangle" style="width:16px; height:16px; flex-shrink: 0;"></i>
            <span class="warning-text"></span>
        </div>
    `;
    container.appendChild(row);
    updateRowTotal(row.querySelector('.item-qtd'));
    if (window.lucide) lucide.createIcons();
    window.updateVinculoDisplay(row);
    
    // Check populated data initially
    checkSimilarRecentItem(row);
    
    calculateTotal();

    if (shouldFocus) {
        setTimeout(() => {
            row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            const targetEl = row.querySelector('.type-btn.active') || row.querySelector('.type-btn');
            if (targetEl) {
                targetEl.focus();
            }
        }, 50);
    }
}

window.handleItemTypeBtnKeydown = (e, btn) => {
    if (!e || !btn) return;
    const row = btn.closest('.item-row');
    if (!row) return;
    const btns = Array.from(row.querySelectorAll('.item-type-toggle .type-btn'));
    const curType = btn.dataset.itemType || (btn.innerText.trim().toUpperCase() === 'SERVIÇO' ? 'servico' : 'peca');

    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextType = curType === 'peca' ? 'servico' : 'peca';
        const nextBtn = btns.find(b => (b.dataset.itemType || (b.innerText.trim().toUpperCase() === 'SERVIÇO' ? 'servico' : 'peca')) === nextType) || btn;
        if (typeof window.setItemType === 'function') window.setItemType(nextBtn, nextType);
        nextBtn.focus();
        return;
    }

    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        const primaryInput = curType === 'servico'
            ? row.querySelector('.item-servico-desc')
            : row.querySelector('.item-produto-search');
        if (primaryInput) primaryInput.focus();
    }
};

window.toggleRowStock = (el, forceState) => {
    if (!el) return;
    if (typeof forceState === 'boolean') {
        if (forceState) el.classList.add('active');
        else el.classList.remove('active');
    } else {
        el.classList.toggle('active');
    }
    const isStock = el.classList.contains('active');
    if (el.nextElementSibling) {
        el.nextElementSibling.innerText = isStock ? 'SIM' : 'NÃO';
    }
    const row = el.closest('.item-row');
    if (!row) return;
    
    const vin = row.querySelector('.item-vinculo-section');
    const ven = row.querySelector('.item-venda-section');
    const line3 = row.querySelector('.item-line-3');

    if (isStock) {
        if (vin) vin.style.display = 'none';
        if (ven) ven.style.display = 'flex';
        const mWrap = row.querySelector('.maint-toggle-wrapper');
        if (mWrap) mWrap.style.display = 'none';
        const mPan = row.querySelector('.maint-details-panel');
        if (mPan) mPan.style.display = 'none';
        if (line3) line3.style.display = 'none';
    } else {
        if (vin) vin.style.display = 'flex';
        if (ven) ven.style.display = 'none';
        const mWrap = row.querySelector('.maint-toggle-wrapper');
        if (mWrap) mWrap.style.display = 'flex';
        const mCtrl = row.querySelector('.maint-control-toggle');
        const mPan = row.querySelector('.maint-details-panel');
        if (mCtrl && mCtrl.classList.contains('active') && mPan) {
            mPan.style.display = 'grid';
        }
        if (line3) line3.style.display = 'grid';
        if (window.updateVinculoDisplay) window.updateVinculoDisplay(row);
    }
};

window.handleItemCcChange = (selectEl) => {
    if (!selectEl) return;
    const selectedText = selectEl.options[selectEl.selectedIndex]?.text || '';
    if (selectedText.toUpperCase().includes('ESTOQUE')) {
        const row = selectEl.closest('.item-row');
        if (row) {
            const stockToggle = row.querySelector('.stock-toggle');
            if (stockToggle && !stockToggle.classList.contains('active')) {
                window.toggleRowStock(stockToggle, true);
            }
        }
    }
};

function isLikelyTireText(text) {
    const norm = String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    if (!/\bpneus?\b/.test(norm)) return false;
    const excludeRe = /\b(bicos?|valvulas?|calotas?|camaras?|protetor(?:es)?|cola|remendos?|tampas?|manometro|calibrador|saco)\b/;
    if (excludeRe.test(norm)) return false;
    return true;
}

window.toggleRowPneu = (el, forceState) => {
    if (!el) return;
    if (typeof forceState === 'boolean') {
        el.classList.toggle('active', forceState);
    } else {
        el.classList.toggle('active');
        el.dataset.manualPneu = '1';
    }
    const isActive = el.classList.contains('active');
    if (el.nextElementSibling) el.nextElementSibling.innerText = isActive ? 'SIM' : 'NÃO';
};

window.autoDetectRowPneu = (row) => {
    if (!row) return;
    const pneuToggle = row.querySelector('.pneu-generate-toggle');
    if (!pneuToggle || pneuToggle.dataset.manualPneu === '1') return;
    const typeBtn = row.querySelector('.type-btn.active');
    if (typeBtn && typeBtn.innerText.trim().toUpperCase() === 'SERVIÇO') return;

    const prodId = row.querySelector('.item-produto')?.value || '';
    const searchVal = row.querySelector('.item-produto-search')?.value || '';
    const prodObj = prodId
        ? ((inventoryProducts || []).find(p => String(p.id) === String(prodId)) ||
           (config.produtos || []).find(p => String(p.id) === String(prodId)))
        : null;
    const probe = `${searchVal} ${prodObj?.nome || ''} ${prodObj?.categoria || ''}`;
    window.toggleRowPneu(pneuToggle, isLikelyTireText(probe));
};

function parseTireMetadataFromCompraItem(item, prodObj) {
    const rawName = String(prodObj?.nome || item?.produto || item?.descricaoServico || '').trim();
    const medidaMatch = rawName.match(/\b(\d{3}\/\d{2}\s*R\s*\d{2}[A-Z]?)\b/i);
    const medida = medidaMatch ? medidaMatch[1].toUpperCase().replace(/\s+/g, '') : '';
    const marca = String(prodObj?.marca || '').trim() ||
        rawName.replace(/^pneus?\s+/i, '').split(/[\s\-()]+/).filter(t => t && !/^\d/.test(t))[0] ||
        '';
    const modelo = rawName.slice(0, 120);
    return { marca: marca.toUpperCase(), modelo, medida };
}

async function generatePneusFromCompra(client, compraId, compraData, fornNome, targetItens) {
    const tireItems = (targetItens || []).filter(it => it && it.gerarPneus && it.tipo !== 'servico');
    if (!client || tireItems.length === 0) return { createdCount: 0 };

    const activeEmail = window.currentUser?.email || localStorage.getItem('user_email') || 'compras@sistema';
    const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
    const safeCompraId = compraId ? String(compraId).trim() : null;
    const safeFornecedorId = isUuid(compraData?.fornecedorId) ? compraData.fornecedorId : null;
    const dataCompra = compraData?.dataEmissao || new Date().toISOString().slice(0, 10);

    let createdCount = 0;
    for (const it of tireItems) {
        const qty = Math.min(200, Math.floor(Number(it.quantidade) || 0));
        if (qty <= 0) continue;

        const prodObj = it.produtoId
            ? ((inventoryProducts || []).find(p => String(p.id) === String(it.produtoId)) ||
               (config.produtos || []).find(p => String(p.id) === String(it.produtoId)))
            : null;
        const meta = parseTireMetadataFromCompraItem(it, prodObj);
        const estoqueItemId = (it.estoque && isUuid(it.produtoId)) ? it.produtoId : null;
        const valorUnit = parseFloat(it.valorUnitario) || 0;

        const rows = Array.from({ length: qty }, () => ({
            codigo: '',
            marca: meta.marca,
            modelo: meta.modelo,
            medida: meta.medida,
            status: 'EM_ESTOQUE_NOVO',
            valor_compra: valorUnit,
            custo_consertos: 0,
            km_acumulado: 0,
            km_instalacao: 0,
            meta_km: 50000,
            sulco_minimo_mm: 3.0,
            data_compra: dataCompra,
            fornecedor_id: safeFornecedorId,
            fornecedor_nome: fornNome || '',
            numero_nota: compraData?.numeroNota || '',
            compra_id: safeCompraId,
            estoque_item_id: estoqueItemId,
            estoque_baixado: false,
            observacoes: `Gerado automaticamente pela Compra NF #${compraData?.numeroNota || '-'}`
        }));

        try {
            const { data: inserted, error: insErr } = await client
                .from('pneus')
                .insert(rows)
                .select('id, codigo');

            if (insErr) {
                const msg = String(insErr.message || '').toLowerCase();
                if (insErr.code === '42P01' || insErr.code === 'PGRST205' || msg.includes('does not exist') || msg.includes('schema cache')) {
                    console.warn('⚠️ Tabela public.pneus ainda não criada (execute sql/62_controle_pneus.sql). Pneus não gerados.');
                    return { createdCount: 0, schemaMissing: true };
                }
                console.error('❌ Erro ao gerar pneus pela compra:', insErr);
                continue;
            }

            if (Array.isArray(inserted) && inserted.length > 0) {
                createdCount += inserted.length;
                const movRows = inserted.map(p => ({
                    pneu_id: p.id,
                    tipo_evento: 'ENTRADA_COMPRA',
                    data_evento: dataCompra,
                    custo_evento: valorUnit,
                    fornecedor_nome: fornNome || '',
                    observacao: `Entrada pela Compra NF #${compraData?.numeroNota || '-'} (${it.produto || meta.modelo})`,
                    usuario_email: activeEmail
                }));
                const { error: movErr } = await client.from('pneus_movimentacoes').insert(movRows);
                if (movErr) {
                    console.warn('⚠️ Aviso ao registrar movimentação inicial dos pneus:', movErr);
                }
            }
        } catch (err) {
            console.error('❌ Erro inesperado ao gerar pneus da compra:', err);
        }
    }

    if (createdCount > 0) {
        console.log(`🛞 ${createdCount} pneu(s) individual(is) gerado(s) automaticamente pela NF #${compraData?.numeroNota || '-'}`);
    }
    return { createdCount };
}

window.setItemType = (btn, type) => {
    const row = btn.closest('.item-row');
    const pecaGroup = row.querySelector('.peca-input-group');
    const servGroup = row.querySelector('.servico-input-group');
    const prodActions = row.querySelector('.product-actions-group');
    const servActions = row.querySelector('.servico-actions-group');
    const estWrapper = row.querySelector('.estoque-toggle-wrapper');
    const pneuWrapper = row.querySelector('.pneu-toggle-wrapper');
    const vdaWrapper = row.querySelector('.item-venda-section');
    const stockToggle = row.querySelector('.stock-toggle');
    const vinculoSection = row.querySelector('.item-vinculo-section');
    const line3 = row.querySelector('.item-line-3');

    // Reset buttons
    btn.parentElement.querySelectorAll('.type-btn').forEach(b => {
        b.classList.remove('active');
        b.style.background = 'transparent';
        b.style.color = 'var(--text-muted)';
    });
    btn.classList.add('active');
    btn.style.background = 'var(--primary)';
    btn.style.color = '#fff';

    if (type === 'peca') {
        pecaGroup.style.display = 'block';
        servGroup.style.display = 'none';
        prodActions.style.display = 'flex';
        if (servActions) servActions.style.display = 'none';
        estWrapper.style.display = 'flex';
        if (pneuWrapper) pneuWrapper.style.display = 'flex';
        
        // Restore stock toggle state logic
        if (stockToggle.classList.contains('active')) {
            vdaWrapper.style.display = 'flex';
            vinculoSection.style.display = 'none';
            row.querySelector('.maint-toggle-wrapper').style.display = 'none';
            row.querySelector('.maint-details-panel').style.display = 'none';
            if (line3) line3.style.display = 'none';
        } else {
            vdaWrapper.style.display = 'none';
            vinculoSection.style.display = 'flex';
            row.querySelector('.maint-toggle-wrapper').style.display = 'flex';
            if (row.querySelector('.maint-control-toggle').classList.contains('active')) {
                row.querySelector('.maint-details-panel').style.display = 'grid';
            }
            if (line3) line3.style.display = 'grid';
            window.updateVinculoDisplay(row);
        }
    } else {
        pecaGroup.style.display = 'none';
        servGroup.style.display = 'block';
        prodActions.style.display = 'none';
        if (servActions) servActions.style.display = 'flex';
        estWrapper.style.display = 'none';
        if (pneuWrapper) {
            pneuWrapper.style.display = 'none';
            const pt = pneuWrapper.querySelector('.pneu-generate-toggle');
            if (pt) {
                pt.classList.remove('active');
                if (pt.nextElementSibling) pt.nextElementSibling.innerText = 'NÃO';
            }
        }
        vdaWrapper.style.display = 'none';
        vinculoSection.style.display = 'flex'; // Services always need a link
        row.querySelector('.maint-toggle-wrapper').style.display = 'flex';
        if (row.querySelector('.maint-control-toggle').classList.contains('active')) {
            row.querySelector('.maint-details-panel').style.display = 'grid';
        }
        if (line3) line3.style.display = 'grid';
        window.updateVinculoDisplay(row);
    }
    calculateTotal();
    if (row && typeof window.checkSimilarRecentItem === 'function') {
        window.autoDetectRowPneu(row);
        window.checkSimilarRecentItem(row);
    }
};

window.toggleMaintControl = (el) => {
    el.classList.toggle('active');
    const isActive = el.classList.contains('active');
    el.nextElementSibling.innerText = isActive ? 'SIM' : 'NÃO';
    const row = el.closest('.item-row');
    const panel = row.querySelector('.maint-details-panel');
    panel.style.display = isActive ? 'grid' : 'none';
    
    window.updateVinculoDisplay(row);
};

window.updateVinculoDisplay = (row) => {
    const isPessoa = !row.querySelector('.vinculo-btns button:last-child').classList.contains('inactive');
    const maintActive = row.querySelector('.maint-control-toggle')?.classList.contains('active');
    
    const vehWrapper = row.querySelector('.item-veiculo-wrapper');
    const pesWrapper = row.querySelector('.item-pessoa-wrapper');
    
    if (!vehWrapper || !pesWrapper) return;
    
    if (isPessoa) {
        pesWrapper.style.display = 'block';
        if (maintActive) {
            vehWrapper.style.display = 'block';
            vehWrapper.querySelector('.item-veiculo-search').placeholder = "Placa da manutenção...";
        } else {
            vehWrapper.style.display = 'none';
            // Clear vehicle inputs when maintenance is inactive and vinculo is Pessoa
            vehWrapper.querySelector('.item-veiculo-search').value = '';
            vehWrapper.querySelector('.item-veiculo').value = '';
        }
    } else {
        pesWrapper.style.display = 'none';
        vehWrapper.style.display = 'block';
        vehWrapper.querySelector('.item-veiculo-search').placeholder = "Buscar placa...";
    }
};

window.handleMaintControleChange = (el) => {
    const row = el.closest('.item-row');
    const val = el.value;
    row.querySelector('.maint-km-extra').style.display = val === 'KM' ? 'block' : 'none';
    row.querySelector('.maint-data-extra').style.display = val === 'DATA' ? 'block' : 'none';
};

window.handleMaintGarantiaChange = (el) => {
    const row = el.closest('.item-row');
    row.querySelector('.maint-garantia-extra').style.display = el.value === 'true' ? 'block' : 'none';
};

window.setLinkType = (btn, type) => {
    const parent = btn.parentElement;
    const row = btn.closest('.item-row');
    parent.querySelectorAll('.btn-vinculo').forEach(b => b.classList.add('inactive'));
    btn.classList.remove('inactive');
    
    window.updateVinculoDisplay(row);
    if (row && typeof window.checkSimilarRecentItem === 'function') {
        window.autoDetectRowPneu(row);
        window.checkSimilarRecentItem(row);
    }
};

let currentAutocompleteIndex = -1;

// Posiciona dropdown com position:fixed, quebrando overflow do modal
function positionDropdown(inputEl, resultsDiv) {
    const rect = inputEl.getBoundingClientRect();
    resultsDiv.style.position = 'fixed';
    resultsDiv.style.top      = (rect.bottom + 4) + 'px';
    resultsDiv.style.left     = rect.left + 'px';
    resultsDiv.style.width    = rect.width + 'px';
    resultsDiv.style.zIndex   = '99999';
    resultsDiv.style.maxHeight = '250px';
    resultsDiv.style.overflowY = 'auto';
}

window.handleAutocompleteKeydown = (e, inputEl) => {
    const resultsDiv = inputEl.parentElement.querySelector('.autocomplete-results');
    if (!resultsDiv || resultsDiv.style.display === 'none') return;

    const items = resultsDiv.querySelectorAll('.autocomplete-item');
    if (items.length === 0) return;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        currentAutocompleteIndex++;
        if (currentAutocompleteIndex >= items.length) currentAutocompleteIndex = 0;
        updateAutocompleteHighlight(items);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        currentAutocompleteIndex--;
        if (currentAutocompleteIndex < 0) currentAutocompleteIndex = items.length - 1;
        updateAutocompleteHighlight(items);
    } else if (e.key === 'Enter' || ((e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space') && currentAutocompleteIndex >= 0)) {
        if (currentAutocompleteIndex >= 0) {
            e.preventDefault();
            const target = items[currentAutocompleteIndex];
            if (target) {
                target.click();
            }
            currentAutocompleteIndex = -1;
        }
    } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        resultsDiv.style.display = 'none';
        currentAutocompleteIndex = -1;
    }
};

function updateAutocompleteHighlight(items) {
    items.forEach((item, idx) => {
        if (idx === currentAutocompleteIndex) {
            item.style.background = 'rgba(99, 102, 241, 0.2)';
            item.scrollIntoView({ block: 'nearest' });
        } else {
            item.style.background = 'transparent';
        }
    });
}

window.handleVehicleSearch = (el) => {
    currentAutocompleteIndex = -1;
    const query = el.value.toUpperCase().trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    
    // Se vazio (foco sem texto), mostra todos os veículos disponíveis
    const matches = query.length === 0
        ? vehicles.slice(0, 50)
        : vehicles.filter(v => v.placa.toUpperCase().includes(query)).slice(0, 20);

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhum veículo encontrado...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(v => `
            <div class="autocomplete-item" onclick="selectVehicle('${v.id}', '${v.placa}', this)">
                <span class="prod-name">${v.placa}</span>
            </div>
        `).join('');
    }
    
    positionDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectVehicle = (id, placa, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = wrapper.querySelector('.item-veiculo-search');
    const hiddenId = wrapper.querySelector('.item-veiculo');
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    searchInput.value = placa;
    hiddenId.value = id;
    resultsDiv.style.display = 'none';
    resultsDiv.innerHTML = '';

    const row = itemEl.closest('.item-row');
    if (row) window.checkSimilarRecentItem(row);
    updateCompraOsValidationAndSuggestion();
};

window.handleDriverSearch = (el) => {
    currentAutocompleteIndex = -1;
    const query = el.value.toUpperCase().trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    
    if (query.length === 0) {
        resultsDiv.innerHTML = '';
        resultsDiv.style.display = 'none';
        return;
    }

    const matches = drivers.filter(d => 
        (d.nome_completo || '').toUpperCase().includes(query)
    ).slice(0, 10);

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhum condutor encontrado...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(d => `
            <div class="autocomplete-item" onclick="selectDriver('${d.id}', '${(d.nome_completo || '').replace(/'/g, "\\'")}', this)">
                <span class="prod-name">${d.nome_completo}</span>
            </div>
        `).join('');
    }
    
    positionDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectDriver = (id, nomeCompleto, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = wrapper.querySelector('.item-pessoa');
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    searchInput.value = nomeCompleto;
    resultsDiv.style.display = 'none';
    resultsDiv.innerHTML = '';
};

window.handleFornecedorSearch = (el) => {
    currentAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    const hiddenId = el.parentElement.querySelector('#fornecedorId');
    
    if (el.value.trim() === '') {
        if (hiddenId) hiddenId.value = '';
        refreshCompraOsPanelForFornecedor('');
    }

    const matches = query.length === 0
        ? (config.fornecedores || []).slice(0, 30)
        : (config.fornecedores || []).filter(f => {
            const nameNorm = (f.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const fantasiaNorm = (f.nome_fantasia || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const doc = (f.cnpj_cpf || f.cnpj || f.doc || '').replace(/\D/g, '');
            const cleanQuery = query.replace(/\D/g, '');
            return nameNorm.includes(query) || fantasiaNorm.includes(query) || (cleanQuery.length > 0 && doc.includes(cleanQuery));
          }).slice(0, 30);

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhum fornecedor encontrado...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(f => {
            const displayName = f.nome_fantasia ? `${f.nome} (${f.nome_fantasia})` : f.nome;
            return `
                <div class="autocomplete-item" onclick="selectFornecedor('${f.id}', '${f.nome.replace(/'/g, "\\'")}', this)">
                    <span class="prod-name">${displayName}</span>
                    ${(f.cnpj_cpf || f.cnpj || f.doc) ? `<span class="prod-meta">Doc: ${f.cnpj_cpf || f.cnpj || f.doc}</span>` : ''}
                </div>
            `;
        }).join('');
    }
    
    positionDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectFornecedor = (id, nome, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = wrapper.querySelector('#fornecedorSearch');
    const hiddenId = wrapper.querySelector('#fornecedorId');
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    searchInput.value = nome;
    hiddenId.value = id;
    resultsDiv.style.display = 'none';
    resultsDiv.innerHTML = '';
    
    // Auto-preenchimento do Plano de Contas padrão do Fornecedor
    try {
        const forn = (config.fornecedores || []).find(f => f.id == id);
        if (forn && forn.plano_contas_id && config.categorias) {
            const cat = config.categorias.find(c => c.id === forn.plano_contas_id);
            if (cat) {
                const catSearch = document.getElementById('categoriaSearch');
                const catId = document.getElementById('categoriaId');
                const catLabel = (cat.codigo ? `${cat.codigo} - ` : '') + cat.nome;
                if (catSearch) catSearch.value = catLabel;
                if (catId) catId.value = cat.id;
            }
        }
    } catch (err) {
        console.warn('Erro ao auto-preencher plano de contas do fornecedor em compras:', err);
    }

    // Trigger duplicate check
    if (window.checkDuplicateNota) window.checkDuplicateNota();
    refreshCompraOsPanelForFornecedor(id);
};

window.handleCategoriaSearch = (el) => {
    currentAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    const hiddenId = el.parentElement.querySelector('#categoriaId');
    
    if (el.value.trim() === '') {
        if (hiddenId) hiddenId.value = '';
    }

    let matches = [];
    if (query.length === 0) {
        matches = (config.categorias || []).slice(0, 200);
        matches.sort((a, b) => {
            const aCod = a.codigo || '';
            const bCod = b.codigo || '';
            return aCod.localeCompare(bCod, undefined, { numeric: true, sensitivity: 'base' });
        });
    } else {
        // 1. Encontrar correspondências diretas
        const directMatches = (config.categorias || []).filter(c => {
            const nameNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const cod = (c.codigo || '').toLowerCase();
            return nameNorm.includes(query) || cod.includes(query);
        });

        // 2. Coletar IDs de correspondências diretas, seus descendentes E todos os seus ancestrais (pais/grupos)
        const matchedIds = new Set();
        directMatches.forEach(dm => {
            matchedIds.add(dm.id);

            // Adiciona ancestrais (ex: se dm.codigo = "1.1.03.001", adiciona "1", "1.1", "1.1.03")
            if (dm.codigo) {
                const parts = dm.codigo.split('.');
                for (let i = 1; i < parts.length; i++) {
                    const parentCode = parts.slice(0, i).join('.');
                    const parentCat = (config.categorias || []).find(cat => cat.codigo === parentCode);
                    if (parentCat) {
                        matchedIds.add(parentCat.id);
                    }
                }
            }

            // Adiciona subcategorias descendentes
            if (dm.codigo) {
                (config.categorias || []).forEach(cat => {
                    if (cat.codigo && cat.codigo.startsWith(dm.codigo + '.')) {
                        matchedIds.add(cat.id);
                    }
                });
            }
        });

        matches = (config.categorias || []).filter(c => matchedIds.has(c.id));
        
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
            const isParent = (config.categorias || []).some(cat => cat.parent_id === c.id || (cat.codigo && c.codigo && cat.codigo.startsWith(c.codigo + '.')));
            
            if (isParent) {
                return `
                    <div class="autocomplete-item" style="opacity: 0.6; cursor: not-allowed; background: rgba(255,255,255,0.02); font-weight: bold; border-left: 3px solid rgba(255,255,255,0.1); ${indentStyle}" onclick="event.stopPropagation();">
                        <span class="prod-name" style="color: var(--text-muted);">${label} (Grupo)</span>
                    </div>
                `;
            } else {
                return `
                    <div class="autocomplete-item" style="${indentStyle}" onclick="selectCategoria('${c.id}', '${label.replace(/'/g, "\\'")}', this)">
                        <span class="prod-name">${label}</span>
                    </div>
                `;
            }
        }).join('');
    }
    
    positionDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectCategoria = (id, label, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = wrapper.querySelector('input[type="text"]');
    const hiddenId = wrapper.querySelector('input[type="hidden"]');
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    if (searchInput) searchInput.value = label;
    if (hiddenId) hiddenId.value = id;
    if (resultsDiv) {
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML = '';
    }
};

window.selectServico = (id, descricao, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    if (!wrapper) return;
    const descInput = wrapper.querySelector('.item-servico-desc');
    const idInput = wrapper.querySelector('.item-servico-id');
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    if (descInput) {
        descInput.value = descricao;
        descInput.setAttribute('data-servico-id', id);
    }
    if (idInput) idInput.value = id;
    if (resultsDiv) {
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML = '';
    }

    const row = itemEl.closest('.item-row');
    if (row && typeof window.checkSimilarRecentItem === 'function') {
        window.autoDetectRowPneu(row);
        window.checkSimilarRecentItem(row);
    }
};

window.handleServicoDescSearch = (el) => {
    currentAutocompleteIndex = -1;
    const query = (el.value || '').toLowerCase().trim();
    const resultsDiv = el.parentElement ? el.parentElement.querySelector('.autocomplete-results') : null;
    if (!resultsDiv) return;

    if (query.length < 1) {
        resultsDiv.innerHTML = '';
        resultsDiv.style.display = 'none';
        return;
    }

    if (!window.manutencaoServicos || window.manutencaoServicos.length === 0) {
        if (supabaseClient) {
            supabaseClient.from('manutencao_servicos').select('id, descricao').order('descricao')
                .then(({ data: sv }) => {
                    if (sv && sv.length > 0) {
                        window.manutencaoServicos = sv;
                        handleServicoDescSearch(el);
                    }
                });
        }
    }

    const matches = (window.manutencaoServicos || [])
        .filter(s => s.descricao && s.descricao.toLowerCase().includes(query))
        .slice(0, 10);

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhum serviço encontrado...</div>';
        positionDropdown(el, resultsDiv);
        resultsDiv.style.display = 'block';
        return;
    }

    resultsDiv.innerHTML = matches.map(s => {
        const safeDesc = s.descricao.replace(/'/g, "\\'").replace(/"/g, '&quot;');
        return `
        <div class="autocomplete-item"
             style="padding: 0.6rem 0.8rem; cursor: pointer; background: var(--bg-card, #1e293b); border-bottom: 1px solid rgba(255,255,255,0.05);"
             data-servico-id="${s.id}"
             onclick="selectServico('${s.id}', '${safeDesc}', this)"
             onmousedown="event.preventDefault(); selectServico('${s.id}', '${safeDesc}', this);">
            <span style="font-size:0.85rem; font-weight:600;">${s.descricao}</span>
        </div>
        `;
    }).join('');
    positionDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.handleProductSearch = (el) => {
    currentAutocompleteIndex = -1;
    const query = el.value.toLowerCase().trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    
    if (query.length === 0) {
        resultsDiv.innerHTML = '';
        resultsDiv.style.display = 'none';
        return;
    }

    const matches = inventoryProducts.filter(p => 
        p.nome.toLowerCase().includes(query) || 
        (p.ref && p.ref.toLowerCase().includes(query)) ||
        (p.marca && p.marca.toLowerCase().includes(query)) ||
        (p.codigo_barras && p.codigo_barras.toLowerCase().includes(query)) ||
        (p.codigo_interno && p.codigo_interno.toLowerCase().includes(query))
    ).slice(0, 10);

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhum produto encontrado...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(p => `
            <div class="autocomplete-item" onclick="selectProduct('${p.id}', '${p.nome.replace(/'/g, "\\'")}', '${(p.marca || '').replace(/'/g, "\\'")}', this)">
                <span class="prod-name">${p.nome}</span>
                <span class="prod-meta">${p.marca || 'SEM MARCA'} | SKU: ${p.ref || '---'} | EAN: ${p.codigo_barras || '---'}</span>
                <span class="prod-meta" style="color:var(--primary); font-weight:600; margin-top:0.1rem;">APP: ${p.aplicacao || 'UNIVERSAL'}</span>
                <span class="prod-meta">ESTOQUE ATUAL: ${p.estoque_atual} ${p.unidade || ''}</span>
            </div>
        `).join('');
    }
    
    positionDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectProduct = (id, nome, marca, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = wrapper.querySelector('.item-produto-search');
    const hiddenId = wrapper.querySelector('.item-produto');
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    searchInput.value = `${nome} ${marca ? `(${marca})` : ''}`;
    hiddenId.value = id;
    resultsDiv.style.display = 'none';
    resultsDiv.innerHTML = '';

    const row = itemEl.closest('.item-row');
    if (row) {
        // Se a linha não tem placa de veículo nem pessoa vinculada, ativa automaticamente o modo Estoque (SIM)
        const vehInput = row.querySelector('.item-veiculo');
        const pessoaInput = row.querySelector('.item-pessoa');
        const hasVehicleOrPerson = (vehInput && vehInput.value) || (pessoaInput && pessoaInput.value.trim());
        const stockToggle = row.querySelector('.stock-toggle');

        if (!hasVehicleOrPerson && stockToggle && !stockToggle.classList.contains('active')) {
            window.toggleRowStock(stockToggle, true);
        }

        // Sincroniza VALOR VENDA conforme existência de margem cadastrada no produto
        const prodObj = (inventoryProducts || []).find(p => String(p.id) === String(id)) ||
                        (config.produtos || []).find(p => String(p.id) === String(id));
        const vendaInput = row.querySelector('.item-venda');
        if (vendaInput) {
            const prodCusto = parseFloat(prodObj?.valor_custo) || 0;
            const prodVenda = parseFloat(prodObj?.valor_venda) || 0;
            const hasMargin = prodVenda > 0 && prodCusto > 0 && Math.abs(prodVenda - prodCusto) > 0.009;
            const unitVal = parseFloat(row.querySelector('.item-unit')?.value) || 0;

            delete vendaInput.dataset.manualVenda;
            if (!hasMargin) {
                vendaInput.dataset.autoSync = '1';
                const syncVal = unitVal > 0 ? unitVal : (prodVenda || prodCusto || '');
                vendaInput.value = syncVal;
            } else {
                vendaInput.dataset.autoSync = '0';
                if (!vendaInput.value || parseFloat(vendaInput.value) === 0) {
                    vendaInput.value = prodVenda;
                }
            }
        }

        window.autoDetectRowPneu(row);
        window.checkSimilarRecentItem(row);
    }
};

// Close autocomplete when clicking outside
document.addEventListener('click', (e) => {
    if (!e.target.closest('.autocomplete-wrapper')) {
        document.querySelectorAll('.autocomplete-results').forEach(el => el.style.display = 'none');
    }
});

window.addAdditionalRow = (data) => {
    const container = document.getElementById('additionalContainer');
    if (!container) return;
    const rowId = 'add_' + Date.now() + Math.random().toString(36).slice(2, 6);
    const row = document.createElement('div');
    row.style = "display: grid; grid-template-columns: 2fr 1fr auto; gap: 1rem; align-items: center; background:rgba(255,255,255,0.02); padding:0.8rem; border-radius:10px;";
    row.id = rowId;
    const descVal = data?.descricao || '';
    const numVal = data?.valor !== undefined ? data.valor : 0;
    row.innerHTML = `<input type="text" class="add-desc compra-input" placeholder="Ex: Frete, Seguro, Imposto..." value="${descVal}"> <input type="number" step="0.01" class="add-val compra-input" value="${numVal}" onchange="calculateTotal()" oninput="calculateTotal()"> <button type="button" class="btn-remove" onclick="document.getElementById('${rowId}').remove(); calculateTotal();" title="Excluir Custo Adicional"><i data-lucide="x" style="width:16px;"></i></button>`;
    container.appendChild(row);
    if (window.lucide) lucide.createIcons();
};

window.addDescontoRow = (data) => {
    const container = document.getElementById('descontoContainer');
    if (!container) return;
    const rowId = 'desc_' + Date.now() + Math.random().toString(36).slice(2, 6);
    const row = document.createElement('div');
    row.style = "display: grid; grid-template-columns: 2fr 1fr auto; gap: 1rem; align-items: center; background:rgba(239,68,68,0.05); padding:0.8rem; border-radius:10px; border: 1px solid rgba(239,68,68,0.15);";
    row.id = rowId;
    const descVal = data?.descricao || '';
    const numVal = data?.valor !== undefined ? data.valor : 0;
    row.innerHTML = `<input type="text" class="desc-desc compra-input" placeholder="Ex: Desconto pontualidade, abatimento..." value="${descVal}"> <input type="number" step="0.01" min="0" class="desc-val compra-input" value="${numVal}" style="color: #ef4444; font-weight: 700;" onchange="calculateTotal()" oninput="calculateTotal()"> <button type="button" class="btn-remove" onclick="document.getElementById('${rowId}').remove(); calculateTotal();" title="Excluir Desconto"><i data-lucide="x" style="width:16px;"></i></button>`;
    container.appendChild(row);
    if (window.lucide) lucide.createIcons();
    calculateTotal();
};

window.toggleParcelasSection = (el) => {
    el.classList.toggle('active');
    const visible = el.classList.contains('active');
    document.getElementById('parcelasSection').style.display = visible ? 'block' : 'none';
    const qtyWrapper = document.getElementById('qtdParcWrapper');
    const prazoWrapper = document.getElementById('prazoParcWrapper');
    qtyWrapper.style.opacity = visible ? '1' : '0.5';
    qtyWrapper.style.pointerEvents = visible ? 'auto' : 'none';
    if (prazoWrapper) {
        prazoWrapper.style.opacity = visible ? '1' : '0.5';
        prazoWrapper.style.pointerEvents = visible ? 'auto' : 'none';
    }
    if (!visible) {
        const chkCompra = document.getElementById('chkCompraFixarMesmoDia');
        if (chkCompra) chkCompra.checked = false;
    }

    // Anular campo de vencimento principal para evitar conflito
    const vencimentoInput = document.getElementById('vencimentoNota');
    if (visible) {
        vencimentoInput.value = '';
        vencimentoInput.disabled = true;
        if (vencimentoInput.parentElement) {
            vencimentoInput.parentElement.style.opacity = '0.5';
            vencimentoInput.parentElement.style.pointerEvents = 'none';
        }
    } else {
        vencimentoInput.disabled = false;
        if (vencimentoInput.parentElement) {
            vencimentoInput.parentElement.style.opacity = '1';
            vencimentoInput.parentElement.style.pointerEvents = 'auto';
        }
        // Restaura a data de hoje se estiver vazio
        if (!vencimentoInput.value) {
            vencimentoInput.valueAsDate = new Date();
        }
    }

    if (visible) generateInstallments();
    calculateTotal();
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

window.recalculateInstallmentDates = () => {
    const rows = document.querySelectorAll('#parcelasContainer .parcela-row');
    if (rows.length === 0) return;

    const firstDateInput = rows[0].querySelector('.parc-date');
    if (!firstDateInput || !firstDateInput.value) return;

    const prazoDias = parseInt(document.getElementById('prazoParcelas')?.value) || 30;
    const fixarMesmoDia = document.getElementById('chkCompraFixarMesmoDia')?.checked || false;

    rows.forEach((row, idx) => {
        if (idx === 0) return; // Mantém a data definida na Parcela 1
        
        const dateInput = row.querySelector('.parc-date');
        if (dateInput) {
            dateInput.value = calculateInstallmentDate(firstDateInput.value, idx, prazoDias, fixarMesmoDia);
        }
    });

    calculateTotal();
};

window.onCompraParcelaDateChange = (parcelaNum) => {
    if (parcelaNum === 1) {
        window.recalculateInstallmentDates();
    } else {
        // Se o usuário editar manualmente qualquer parcela > 1, desmarca a opção 'Fixar mesmo dia'
        const chk = document.getElementById('chkCompraFixarMesmoDia');
        if (chk && chk.checked) {
            chk.checked = false;
        }
    }
    calculateTotal();
};

function redistributeInstallmentValues(values, changedIndex, totalAmount) {
    if (!Array.isArray(values)) return [];
    const totalCount = values.length;
    const result = values.map(v => Math.round((parseFloat(v) || 0) * 100) / 100);
    if (totalCount <= 1 || changedIndex < 0 || changedIndex >= totalCount - 1) {
        return result;
    }

    let somaFixadaCentavos = 0;
    for (let i = 0; i <= changedIndex; i++) {
        somaFixadaCentavos += Math.round((parseFloat(values[i]) || 0) * 100);
    }

    const totalCentavos = Math.round((parseFloat(totalAmount) || 0) * 100);
    const centavosRestantes = Math.max(0, totalCentavos - somaFixadaCentavos);
    const remainingCount = totalCount - 1 - changedIndex;

    const baseCentavos = Math.floor(centavosRestantes / remainingCount);
    let restoCentavos = centavosRestantes % remainingCount;

    for (let i = changedIndex + 1; i < totalCount; i++) {
        let parcCentavos = baseCentavos;
        if (restoCentavos > 0) {
            parcCentavos += 1;
            restoCentavos--;
        }
        result[i] = parcCentavos / 100;
    }

    return result;
}

window.onCompraInstallmentValueChange = (changedIndex) => {
    const inputs = Array.from(document.querySelectorAll('#parcelasContainer .parcela-row .parc-val'));
    if (inputs.length <= 1) {
        calculateTotal();
        return;
    }
    const totalNota = calculateTotal();
    const vals = inputs.map(inp => parseFloat(inp.value) || 0);
    const updated = redistributeInstallmentValues(vals, changedIndex, totalNota);
    for (let i = changedIndex + 1; i < inputs.length; i++) {
        inputs[i].value = updated[i].toFixed(2);
    }
    calculateTotal();
};

window.recalcularValoresParcelas = () => {
    const qtyInput = parseInt(document.getElementById('qtdParcelas')?.value) || 1;
    const rows = document.querySelectorAll('#parcelasContainer .parcela-row');
    
    // Se a quantidade de linhas em tela for diferente do input qtdParcelas ou estiver vazio, regenera tudo
    if (rows.length === 0 || rows.length !== qtyInput) {
        window.generateInstallments();
        return;
    }

    const totalNota = calculateTotal();
    const qty = rows.length;
    const baseVal = Math.floor((totalNota / qty) * 100) / 100;
    const diff = Number((totalNota - (baseVal * qty)).toFixed(2));

    rows.forEach((row, idx) => {
        const input = row.querySelector('.parc-val');
        if (input) {
            const val = (idx === qty - 1) ? Number((baseVal + diff).toFixed(2)) : baseVal;
            input.value = val.toFixed(2);
        }
    });

    calculateTotal();
};

window.generateInstallments = () => {
    const container = document.getElementById('parcelasContainer');
    if (!container) return;

    const qty = parseInt(document.getElementById('qtdParcelas').value) || 1;
    const prazoDias = parseInt(document.getElementById('prazoParcelas')?.value) || 30;
    const fixarMesmoDia = document.getElementById('chkCompraFixarMesmoDia')?.checked || false;
    const totalNota = calculateTotal();
    const baseVal = Math.floor((totalNota / qty) * 100) / 100;
    const diff = Number((totalNota - (baseVal * qty)).toFixed(2));
    container.innerHTML = '';

    const dataCompraInput = document.getElementById('dataCompra')?.value;
    let baseDateStr = '';
    if (dataCompraInput) {
        const [year, month, day] = dataCompraInput.split('-').map(Number);
        const firstDueDate = new Date(year, month - 1, day + prazoDias);
        const yyyy = firstDueDate.getFullYear();
        const mm = String(firstDueDate.getMonth() + 1).padStart(2, '0');
        const dd = String(firstDueDate.getDate()).padStart(2, '0');
        baseDateStr = `${yyyy}-${mm}-${dd}`;
    } else {
        const now = new Date();
        const firstDueDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + prazoDias);
        const yyyy = firstDueDate.getFullYear();
        const mm = String(firstDueDate.getMonth() + 1).padStart(2, '0');
        const dd = String(firstDueDate.getDate()).padStart(2, '0');
        baseDateStr = `${yyyy}-${mm}-${dd}`;
    }

    for (let i = 1; i <= qty; i++) {
        const formattedDate = calculateInstallmentDate(baseDateStr, i - 1, prazoDias, fixarMesmoDia);
        const val = (i === qty) ? Number((baseVal + diff).toFixed(2)) : baseVal;

        const row = document.createElement('div');
        row.className = 'parcela-row';
        row.style = "display: grid; grid-template-columns: 100px 1fr 1fr 30px; gap: 1.5rem; align-items: center; margin-bottom: 0.8rem; background: rgba(0, 0, 0, 0.2); padding: 0.8rem; border-radius: 10px;";
        row.innerHTML = `
            <div style="font-weight: 700; color: var(--primary)">Parcela ${i}</div>
            <input type="date" class="parc-date compra-input" value="${formattedDate}" onchange="window.onCompraParcelaDateChange(${i})" oninput="window.onCompraParcelaDateChange(${i})">
            <input type="number" step="0.01" class="parc-val compra-input" value="${val.toFixed(2)}" oninput="window.onCompraInstallmentValueChange(${i - 1})" onchange="window.onCompraInstallmentValueChange(${i - 1})">
            <i data-lucide="info" style="width:14px; opacity: 0.5"></i>
        `;
        container.appendChild(row);
    }
    if (window.lucide) lucide.createIcons();
    calculateTotal();
};

function calculateWeightedAveragePrice(oldStock, oldPrice, incomingQty, incomingPrice) {
    const prevQty = parseFloat(oldStock) || 0;
    const prevVal = parseFloat(oldPrice) || 0;
    const addQty = parseFloat(incomingQty) || 0;
    const addVal = parseFloat(incomingPrice) || 0;
    if (addQty <= 0) return Math.round(prevVal * 100) / 100;
    if (prevQty <= 0 || prevVal <= 0) return Math.round(addVal * 100) / 100;
    const avg = ((prevQty * prevVal) + (addQty * addVal)) / (prevQty + addQty);
    return Math.round(avg * 100) / 100;
}

function updateRowTotal(el) {
    const row = el.closest('.item-row');
    const qtd = parseFloat(row.querySelector('.item-qtd').value) || 0;
    const unit = parseFloat(row.querySelector('.item-unit').value) || 0;

    if (el && el.classList && el.classList.contains('item-unit')) {
        const vendaInput = row.querySelector('.item-venda');
        if (vendaInput) {
            const canSync = vendaInput.dataset.autoSync === '1' ||
                (vendaInput.dataset.manualVenda !== '1' && (!vendaInput.value || parseFloat(vendaInput.value) === 0));
            if (canSync) {
                vendaInput.value = unit > 0 ? unit : '';
            }
        }
    }

    const total = qtd * unit;
    row.querySelector('.item-total-row').value = total.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    calculateTotal();
}

function calculateTotal() {
    let subtotalPecas = 0;
    let subtotalServicos = 0;
    let subtotalAdicionais = 0;
    let subtotalDescontos = 0;

    document.querySelectorAll('.item-row').forEach(row => {
        const typeBtn = row.querySelector('.type-btn.active');
        const isServico = typeBtn?.innerText.trim().toUpperCase() === 'SERVIÇO';
        
        const q = parseFloat(row.querySelector('.item-qtd').value) || 0;
        const u = parseFloat(row.querySelector('.item-unit').value) || 0;
        const total = q * u;
        
        if (isServico) subtotalServicos += total;
        else subtotalPecas += total;
    });

    document.querySelectorAll('.add-val').forEach(input => {
        subtotalAdicionais += parseFloat(input.value) || 0;
    });

    document.querySelectorAll('.desc-val').forEach(input => {
        subtotalDescontos += parseFloat(input.value) || 0;
    });

    const subtotalBruto = subtotalPecas + subtotalServicos + subtotalAdicionais;
    const totalGeral = Math.max(0, subtotalBruto - subtotalDescontos);

    const summaryText = document.getElementById('summaryText');
    if (summaryText) {
        const countItems = document.querySelectorAll('.item-row').length;
        const countAdds = document.querySelectorAll('.add-val').length;
        const countDescs = document.querySelectorAll('.desc-val').length;
        summaryText.innerHTML = `
            <div style="display:flex; gap:1.2rem; font-size:0.65rem; color:var(--text-muted); font-weight:800; margin-top:0.3rem; text-transform:uppercase; flex-wrap:wrap;">
                <span>PEÇAS: R$ ${subtotalPecas.toFixed(2)}</span>
                <span>SERVIÇOS: R$ ${subtotalServicos.toFixed(2)}</span>
                <span>OUTROS: R$ ${subtotalAdicionais.toFixed(2)}</span>
                ${subtotalDescontos > 0 ? `<span style="color:#ef4444; font-weight:900;">DESCONTOS: - R$ ${subtotalDescontos.toFixed(2)}</span>` : ''}
            </div>
            <div style="margin-top:0.2rem; font-size:0.8rem; opacity:0.7;">
                ${countItems} itens + ${countAdds} adicionais${countDescs > 0 ? ` - ${countDescs} desconto(s)` : ''}
            </div>
        `;
    }
    
    const totalVisual = document.getElementById('totalNotaVisual');
    if (totalVisual) {
        totalVisual.innerText = totalGeral.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    const toggleP = document.getElementById('toggleParcelas');
    if (toggleP?.classList.contains('active')) {
        let sumParc = 0;
        document.querySelectorAll('#parcelasContainer .parc-val').forEach(inp => sumParc += parseFloat(inp.value) || 0);
        sumParc = Math.round(sumParc * 100) / 100;
        const totalArred = Math.round(totalGeral * 100) / 100;
        const diff = Math.round((sumParc - totalArred) * 100) / 100;
        const sumParcEl = document.getElementById('sumParcelas');
        if (sumParcEl) sumParcEl.innerText = sumParc.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
        const isValid = Math.abs(diff) < 0.01;
        const valMsg = document.getElementById('validationMsg');
        const valDiffText = document.getElementById('validationDiffText');
        if (valMsg) valMsg.style.display = isValid ? 'none' : 'block';
        if (valDiffText) {
            if (isValid) {
                valDiffText.innerText = '';
            } else {
                const sign = diff > 0 ? '+' : '-';
                const absFmt = Math.abs(diff).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                valDiffText.innerText = `(Diferença: ${sign}${absFmt} — exigirá código de confirmação ao salvar)`;
            }
        }
        const btnSave = document.getElementById('btnSaveCompra');
        if (btnSave) {
            btnSave.disabled = false;
            btnSave.style.opacity = '1';
        }
    } else {
        const valMsg = document.getElementById('validationMsg');
        if (valMsg) valMsg.style.display = 'none';
        const btnSave = document.getElementById('btnSaveCompra');
        if (btnSave) {
            btnSave.disabled = false;
            btnSave.style.opacity = '1';
        }
    }
    return totalGeral;
}

window.normalizeNotaFiscal = function(num) {
    if (!num) return '';
    let s = String(num).trim();
    s = s.replace(/^[#\s]+/, '');
    if (/^0+$/.test(s)) return '0';
    s = s.replace(/^0+([1-9])/, '$1').trim();
    return s;
};

window.checkDuplicateNota = async function() {
    const fornecedorId = document.getElementById('fornecedorId')?.value;
    const numNotaRaw = document.getElementById('numNota')?.value;
    const alertEl = document.getElementById('dupNotaAlert');
    const inputNota = document.getElementById('numNota');
    const editId = document.getElementById('compraEditId')?.value || window.editId || null;

    const cleanNum = window.normalizeNotaFiscal(numNotaRaw);
    if (!fornecedorId || !cleanNum) {
        if (alertEl) alertEl.style.display = 'none';
        if (inputNota) {
            inputNota.style.borderColor = '';
            inputNota.style.background = '';
        }
        window.compraHasDuplicate = false;
        return false;
    }

    try {
        const client = window.authClient || supabaseClient;
        if (!client) return false;

        // Busca rápida no banco para o fornecedor selecionado
        const { data: list, error } = await client
            .from('compras')
            .select('id, numero_nota, data_emissao')
            .eq('fornecedor_id', fornecedorId)
            .limit(300);

        if (error) {
            console.warn('Aviso ao checar duplicidade:', error);
            return false;
        }

        const duplicate = (list || []).find(c => {
            if (editId && String(c.id) === String(editId)) return false;
            return window.normalizeNotaFiscal(c.numero_nota) === cleanNum;
        });

        if (duplicate) {
            window.compraHasDuplicate = true;
            const dt = duplicate.data_emissao ? formatDateBR(duplicate.data_emissao) : '';
            if (alertEl) {
                alertEl.innerHTML = `<i data-lucide="alert-triangle" style="width:13px; height:13px; vertical-align:middle; display:inline-block; margin-right:3px;"></i> Já existe a nota <strong>#${duplicate.numero_nota}</strong> lançada para este fornecedor ${dt ? `em <strong>${dt}</strong>` : ''} (COD: ${duplicate.id}).`;
                alertEl.style.display = 'block';
                if (window.lucide) lucide.createIcons();
            }
            if (inputNota) {
                inputNota.style.borderColor = '#ef4444';
                inputNota.style.background = 'rgba(239, 68, 68, 0.08)';
            }
            return true;
        } else {
            window.compraHasDuplicate = false;
            if (alertEl) alertEl.style.display = 'none';
            if (inputNota) {
                inputNota.style.borderColor = '';
                inputNota.style.background = '';
            }
            return false;
        }
    } catch (err) {
        console.warn('Erro ao checar duplicidade de nota:', err);
        return false;
    }
};

async function handleSaveCompra(e, saveOptions = {}) {
    if (e) e.preventDefault();
    const skipParcelasMismatchPin = !!saveOptions.skipParcelasMismatchPin;
    const skipOsUnlinkedAlert = !!saveOptions.skipOsUnlinkedAlert;
    const formEditId = document.getElementById('compraEditId')?.value || editId || null;
    const isEditing = !!formEditId;
    if (isEditing) {
        const existingCompra = compras.find(c => String(c.id) === String(formEditId));
        if (existingCompra && (existingCompra.integradoFinanceiro === true || existingCompra.integrado_financeiro === true)) {
            alert('⚠️ Operação bloqueada: Esta nota fiscal já está integrada ao setor Financeiro e não pode ser alterada.\n\nPara modificá-la, o setor Financeiro deve excluir o lançamento correspondente.');
            return;
        }
        if (!canDo('compras_historico', 'edit')) {
            alert('Você não tem permissão para editar compras.');
            return;
        }
    } else {
        if (!canDo('compras_historico', 'add')) {
            alert('Você não tem permissão para lançar compras.');
            return;
        }
    }

    if (window.isSavingCompra) {
        console.warn("⚠️ Processo de salvamento já em andamento. Aguarde a conclusão.");
        return;
    }
    window.isSavingCompra = true;

    const submitBtn = document.querySelector('#compraForm button[type="submit"]') || document.getElementById('btnSalvarCompra');
    const originalBtnText = submitBtn ? submitBtn.innerText : '';
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.style.opacity = '0.6';
        submitBtn.style.pointerEvents = 'none';
        submitBtn.innerText = 'SALVANDO...';
    }

    console.log("🚀 CLIQUE NO BOTÃO SALVAR DETECTADO! Modo:", isEditing ? `EDIÇÃO (${formEditId})` : "NOVA COMPRA");
    const client = window.authClient || supabaseClient;
    
    try {
        const parseBr = (val) => {
            if (!val) return 0;
            let str = val.toString().replace(/\s/g, '');
            if (str.includes(',')) {
                str = str.replace(/\./g, '').replace(',', '.');
            }
            return parseFloat(str) || 0;
        };

        // 1. Header Validation
        const dataCompra = document.getElementById('dataCompra').value;
        const numNota = document.getElementById('numNota').value.trim();
        const especieId = document.getElementById('especieId').value;
        const fornecedorId = document.getElementById('fornecedorId').value;
        
        console.log("📝 Dados do Cabeçalho:", { dataCompra, numNota, especieId, fornecedorId });

        if (!dataCompra || !numNota || !especieId || !fornecedorId) {
            alert('⚠️ Preencha todos os campos: Data, Nº Nota, Espécie e Fornecedor.');
            return;
        }

        // 2. Duplicate Validation (Bloqueio estrito no envio)
        const isDup = await window.checkDuplicateNota();
        if (isDup || window.compraHasDuplicate) {
            const fornObj = config.fornecedores.find(f => f.id == fornecedorId);
            alert(`⚠️ Operação Bloqueada: Já existe uma nota lançada com o número "${numNota}" para o fornecedor "${fornObj ? fornObj.nome : 'selecionado'}".\n\nAltere o número da nota ou selecione o fornecedor correto.`);
            return;
        }

        let finalTotal = calculateTotal();
        let parcelasMismatchAudit = null;
        console.log("💰 Total Calculado:", finalTotal);

        const items = [];
        const itemRows = document.querySelectorAll('.item-row');
        console.log("📦 Qtd de Linhas de Itens:", itemRows.length);

        if (itemRows.length === 0) {
            alert('Adicione pelo menos um item.');
            return;
        }

        let totalDescontosVal = 0;
        document.querySelectorAll('.desc-val').forEach(i => totalDescontosVal += parseFloat(i.value) || 0);
        let totalBrutoVal = 0;
        document.querySelectorAll('.item-row').forEach(row => {
            const q = parseFloat(row.querySelector('.item-qtd').value) || 0;
            const u = parseFloat(row.querySelector('.item-unit').value) || 0;
            totalBrutoVal += (q * u);
        });
        document.querySelectorAll('.add-val').forEach(i => totalBrutoVal += parseFloat(i.value) || 0);

        if (totalDescontosVal > 0 && totalDescontosVal >= totalBrutoVal) {
            alert('A soma dos descontos não pode ser igual ou superior ao valor total dos itens e custos adicionais.');
            return;
        }

        let itemsValid = true;
        let itemErrorMsg = '';

        itemRows.forEach((r, idx) => {
            const typeBtn = r.querySelector('.type-btn.active');
            const isServico = typeBtn?.innerText.trim().toUpperCase() === 'SERVIÇO';
            
            const prodId = isServico ? null : r.querySelector('.item-produto').value;
            const manualProdDesc = isServico ? null : r.querySelector('.item-produto-search').value.trim();
            const servDesc = isServico ? r.querySelector('.item-servico-desc').value.trim() : null;
            const qtd = parseBr(r.querySelector('.item-qtd').value);
            const unit = parseBr(r.querySelector('.item-unit').value);
            const centroCustoId = r.querySelector('.item-cc').value;

            console.log(`🔹 Item ${idx + 1}:`, { isServico, prodId, manualProdDesc, qtd, unit, centroCustoId });

            if (!isServico && !prodId && !manualProdDesc) {
                itemsValid = false;
                itemErrorMsg = `O item ${idx + 1} (Peça) está sem descrição ou produto selecionado.`;
            } else if (isServico && !servDesc) {
                itemsValid = false;
                itemErrorMsg = `O item ${idx + 1} (Serviço) está sem descrição.`;
            } else if (!centroCustoId) {
                itemsValid = false;
                itemErrorMsg = `O item ${idx + 1} está sem Centro de Custo selecionado.`;
            } else if (qtd <= 0 || unit <= 0) {
                itemsValid = false;
                itemErrorMsg = `O item ${idx + 1} deve ter quantidade e valor unitário maiores que zero.`;
            }

            if (itemsValid) {
                const stockT = r.querySelector('.stock-toggle');
                const isToggleActive = stockT ? stockT.classList.contains('active') : false;
                const hasVeh = !!(r.querySelector('.item-veiculo')?.value);
                const hasPessoa = !!(r.querySelector('.item-pessoa')?.value?.trim());
                const ccSelect = r.querySelector('.item-cc');
                const ccText = ccSelect ? (ccSelect.options[ccSelect.selectedIndex]?.text || '') : '';
                const catSearchVal = document.getElementById('categoriaSearch')?.value || '';
                const isEstoqueContext = ccText.toUpperCase().includes('ESTOQUE') || catSearchVal.toUpperCase().includes('ESTOQUE');
                const isEstoqueCalculated = isServico ? false : (
                    (isToggleActive && !!prodId) ||
                    (!!prodId && isEstoqueContext) ||
                    (!!prodId && !hasVeh && !hasPessoa)
                );

                const rawVendaVal = isServico ? 0 : parseBr(r.querySelector('.item-venda').value);
                const resolvedVendaVal = isServico ? 0 : (isEstoqueCalculated && rawVendaVal <= 0 ? unit : rawVendaVal);

                items.push({
                    tipo: isServico ? 'servico' : 'peca',
                    produtoId: prodId,
                    osItemId: r.querySelector('.item-os-item-id')?.value || '',
                    servico_id: (isServico ? (r.querySelector('.item-servico-id')?.value || r.querySelector('.item-servico-desc')?.getAttribute('data-servico-id')) : null) || null,
                    descricaoServico: isServico ? servDesc : manualProdDesc,
                    quantidade: qtd,
                    valorUnitario: unit,
                    valorVenda: resolvedVendaVal,
                    estoque: isEstoqueCalculated,
                    gerarPneus: isServico ? false : (r.querySelector('.pneu-generate-toggle')?.classList.contains('active') || false),
                    pessoa: r.querySelector('.item-pessoa')?.value || '',
                    veiculoId: r.querySelector('.item-veiculo')?.value || '',
                    centroCustoId, // New: item-level CC
                    observacao: r.querySelector('.item-observacao')?.value?.trim() || '',
                    produto: isServico ? servDesc : manualProdDesc,
                    // Maintenance Fields
                    maintControl: r.querySelector('.maint-control-toggle')?.classList.contains('active') || false,
                    maintTipoId: r.querySelector('.maint-tipo-id')?.value || '',
                    maintAcaoId: r.querySelector('.maint-acao-id')?.value || '',
                    maintKm: (r.querySelector('.maint-km')?.value || '').replace(/\D/g, ''),
                    maintControle: r.querySelector('.maint-controle-troca')?.value || 'NENHUMA',
                    maintIntervaloKm: (r.querySelector('.maint-intervalo-km')?.value || '').replace(/\D/g, ''),
                    maintIntervaloMeses: r.querySelector('.maint-intervalo-meses')?.value || '',
                    maintGarantia: r.querySelector('.maint-possui-garantia')?.value === 'true',
                    maintMesesGarantia: r.querySelector('.maint-meses-garantia')?.value || ''
                });
            }
        });

        if (!itemsValid) {
            alert(itemErrorMsg);
            return;
        }

        const formaPgtoId = document.getElementById('tipoPgtoId').value;
        const vencimento = document.getElementById('vencimentoNota').value;
        if (!formaPgtoId) {
            alert('Selecione a forma de pagamento.');
            return;
        }

        // 2b. Validação e vínculo de O.S. (Fornecedor + Placa)
        let linkedOsId = document.getElementById('compraOsId')?.value || '';
        let linkedOsNumero = document.getElementById('compraOsNumero')?.value || '';
        let linkedOsObjForSync = null;
        if (linkedOsId) {
            const osObj = openMaintOSList.find(o => String(o.id) === String(linkedOsId)) || currentLinkedOSObj;
            linkedOsObjForSync = osObj || null;
            if (osObj) {
                if (String(osObj.oficina_id) !== String(fornecedorId)) {
                    alert(`⚠️ Operação Bloqueada: A ${osObj.numero_os || 'O.S.'} pertence a outro Fornecedor/Oficina diferente do selecionado na nota.`);
                    return;
                }
                const hasMatchingPlate = items.some(it => it.veiculoId && String(it.veiculoId) === String(osObj.veiculo_id));
                if (!hasMatchingPlate) {
                    const vehOs = (vehicles || []).find(v => String(v.id) === String(osObj.veiculo_id));
                    alert(`⚠️ Operação Bloqueada: A placa vinculada à ${osObj.numero_os || 'O.S.'} (${vehOs?.placa || osObj.veiculo_id}) não consta nos itens desta nota.\n\nVincule a placa correta nos itens ou remova o vínculo da O.S.`);
                    return;
                }
                linkedOsNumero = osObj.numero_os || linkedOsNumero;
            }
        } else {
            const autoMatchedOs = openMaintOSList.find(o =>
                String(o.oficina_id) === String(fornecedorId) &&
                items.some(it => it.veiculoId && String(it.veiculoId) === String(o.veiculo_id))
            );
            if (autoMatchedOs && !skipOsUnlinkedAlert) {
                openCompraOsUnlinkedAlertModal(autoMatchedOs, saveOptions);
                return;
            }
        }

        // Validate Maintenance Fields
        for (const row of itemRows) {
            const typeBtn = row.querySelector('.type-btn.active');
            const isServico = typeBtn?.innerText.trim().toUpperCase() === 'SERVIÇO';
            const isMaintActive = row.querySelector('.maint-control-toggle')?.classList.contains('active');
            
            if (isMaintActive) {
                const placa = row.querySelector('.item-veiculo-search')?.value;
                const veiculoId = row.querySelector('.item-veiculo')?.value;
                const tipoId = row.querySelector('.maint-tipo-id')?.value;
                const acaoId = row.querySelector('.maint-acao-id')?.value;
                
                if (!veiculoId) {
                    alert(`O serviço "${row.querySelector('.item-servico-desc').value}" está marcado para controle de manutenção, mas não possui um veículo vinculado.`);
                    return;
                }
                if (!tipoId || !acaoId) {
                    alert(`Preencha o Tipo e a Ação de manutenção para o serviço "${row.querySelector('.item-servico-desc').value}".`);
                    return;
                }
            }
        }

        const toggleP = document.getElementById('toggleParcelas');
        const isParcelado = toggleP?.classList.contains('active') || false;
        const qtdParcelas = parseInt(document.getElementById('qtdParcelas').value) || 1;
        let parcelasData = [];

        if (isParcelado) {
            const parcRows = document.querySelectorAll('.parcela-row');
            let sumParc = 0;
            let parcsValid = true;

            parcRows.forEach(row => {
                const d = row.querySelector('.parc-date').value;
                const v = parseBr(row.querySelector('.parc-val').value);
                if (!d || v <= 0) parcsValid = false;
                sumParc += v;
                parcelasData.push({ data: d, valor: v });
            });

            if (!parcsValid) {
                alert('Verifique as datas e valores das parcelas.');
                return;
            }

            const sumParcArred = Math.round(sumParc * 100) / 100;
            const totalItensArred = Math.round(finalTotal * 100) / 100;
            const diffParc = Math.round((sumParcArred - totalItensArred) * 100) / 100;

            if (Math.abs(diffParc) >= 0.01) {
                const fmtBRL = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                const diffSign = diffParc > 0 ? '+' : '-';
                const diffAbsStr = fmtBRL(Math.abs(diffParc));
                if (!skipParcelasMismatchPin) {
                    const detailsHtml = `
                        <div style="background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 12px; padding: 0.85rem 1rem; text-align: left; font-size: 0.84rem; color: #f8fafc; line-height: 1.55;">
                            <div style="display:flex; justify-content:space-between; gap:0.5rem;">
                                <span style="color:#cbd5e1;">Valor dos Itens:</span>
                                <strong>${fmtBRL(totalItensArred)}</strong>
                            </div>
                            <div style="display:flex; justify-content:space-between; gap:0.5rem;">
                                <span style="color:#cbd5e1;">Soma das Parcelas:</span>
                                <strong>${fmtBRL(sumParcArred)}</strong>
                            </div>
                            <div style="display:flex; justify-content:space-between; gap:0.5rem; border-top:1px solid rgba(245,158,11,0.28); margin-top:0.35rem; padding-top:0.35rem; color:#fcd34d; font-weight:800;">
                                <span>Diferença:</span>
                                <span>${diffSign}${diffAbsStr}</span>
                            </div>
                            <div style="margin-top:0.5rem; font-size:0.74rem; color:#fde68a;">
                                Ao confirmar, o <strong>Valor Total da Compra</strong> será atualizado para a soma das parcelas (<strong>${fmtBRL(sumParcArred)}</strong>), mantendo os itens originais.
                            </div>
                        </div>
                    `;
                    window.openPinModal(async () => {
                        await handleSaveCompra(null, { skipParcelasMismatchPin: true });
                    }, {
                        title: 'Divergência nas Parcelas',
                        msg: 'A soma das parcelas não bate com o valor dos itens. Deseja continuar mesmo assim? Digite o código de 6 dígitos para confirmar:',
                        btnText: 'CONFIRMAR E SALVAR MESMO ASSIM',
                        btnBg: '#d97706',
                        iconBg: 'rgba(245, 158, 11, 0.15)',
                        iconColor: '#f59e0b',
                        detailsHtml
                    });
                    return;
                } else {
                    parcelasMismatchAudit = {
                        totalItens: totalItensArred,
                        totalParcelas: sumParcArred,
                        diferenca: diffParc
                    };
                    finalTotal = sumParcArred;
                }
            }

            // Validação de datas retrógradas / virada de ano
            const dataEmissaoVal = document.getElementById('data')?.value;
            const dateWarnings = [];
            parcelasData.forEach((p, idx) => {
                if (dataEmissaoVal && p.data < dataEmissaoVal) {
                    dateWarnings.push(`Parcela #${idx + 1} (${formatDateBR(p.data)}) tem vencimento anterior à data de emissão (${formatDateBR(dataEmissaoVal)}).`);
                } else if (idx > 0 && p.data < parcelasData[idx - 1].data) {
                    dateWarnings.push(`Parcela #${idx + 1} (${formatDateBR(p.data)}) tem vencimento anterior à Parcela #${idx} (${formatDateBR(parcelasData[idx - 1].data)}).`);
                }
            });

            if (dateWarnings.length > 0) {
                const confirmMsg = `Atenção para as datas das parcelas:\n\n• ` + dateWarnings.join('\n• ') + `\n\nIsso costuma ocorrer por engano na digitação do ano durante viradas de ano.\nDeseja salvar mesmo assim?`;
                if (!confirm(confirmMsg)) {
                    return;
                }
            }
        }

        const labelEl = document.getElementById('labelCodUnico');
        const labelText = labelEl.innerText || "";
        const codUnico = labelText.includes(': ') ? labelText.split(': ')[1] : labelText;

        const categoriaId = document.getElementById('categoriaId').value;

        const activeUserName = getCurrentUserDisplayName();
        const existingCompra = editId ? compras.find(x => x.id == editId) : null;
        const prevCompraSnapshot = existingCompra ? {
            numeroNota: existingCompra.numeroNota || existingCompra.numero_nota || '',
            data: existingCompra.data || existingCompra.data_emissao || '',
            fornecedorId: existingCompra.fornecedorId || existingCompra.fornecedor_id || '',
            valorTotal: parseFloat(existingCompra.valorTotal ?? existingCompra.valor_total ?? 0),
            itensCount: (existingCompra.items || existingCompra.itens || []).length,
            qtdParcelas: parseInt(existingCompra.qtdParcelas ?? existingCompra.qtd_parcelas ?? 1)
        } : null;
        const oldExistingItems = existingCompra ? (existingCompra.items || existingCompra.itens || []) : [];
        const hasLinkedStock = oldExistingItems.some(it => (it.estoque === true || it.estoque === 'true') && it.produtoId);

        let finalItens = items;
        if (editId && hasLinkedStock && oldExistingItems.length > 0) {
            // Mescla qtd, valorUnitario e valorVenda editados pelo usuário nos itens originais
            const updatedOriginals = oldExistingItems.map((orig, idx) => {
                const fromForm = items[idx];
                if (!fromForm) return orig;
                return {
                    ...orig,
                    quantidade: fromForm.quantidade ?? orig.quantidade,
                    valorUnitario: fromForm.valorUnitario ?? orig.valorUnitario,
                    valorVenda: fromForm.valorVenda ?? orig.valorVenda,
                    observacao: fromForm.observacao ?? orig.observacao ?? ''
                };
            });
            if (items.length > oldExistingItems.length) {
                // Itens originais (com edições) + novos itens adicionados
                finalItens = [...updatedOriginals, ...items.slice(oldExistingItems.length)];
            } else {
                finalItens = updatedOriginals;
            }
        }

        const formEditId = document.getElementById('compraEditId')?.value || editId || null;

        let obsCompraFinal = document.getElementById('obsCompra')?.value || '';
        if (parcelasMismatchAudit) {
            const fmtBRLObs = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            const signObs = parcelasMismatchAudit.diferenca > 0 ? '+' : '-';
            const nowStrObs = new Date().toLocaleString('pt-BR');
            const obsMismatchLine = `[DIVERGÊNCIA DE PARCELAS AUTORIZADA (${nowStrObs}) por ${activeUserName}]: Itens ${fmtBRLObs(parcelasMismatchAudit.totalItens)} | Parcelas ${fmtBRLObs(parcelasMismatchAudit.totalParcelas)} | Diferença: ${signObs}${fmtBRLObs(Math.abs(parcelasMismatchAudit.diferenca))} (Valor Total ajustado para soma das parcelas).`;
            if (!obsCompraFinal.includes(obsMismatchLine)) {
                obsCompraFinal = obsCompraFinal.trim() ? `${obsCompraFinal.trim()}\n${obsMismatchLine}` : obsMismatchLine;
            }
        }

        const compraData = {
            id: formEditId || codUnico, 
            codUnico: formEditId || codUnico,
            data: dataCompra,
            numeroNota: numNota,
            especieId,
            fornecedorId,
            formaPgtoId,
            categoriaId,
            vencimento,
            itens: finalItens,
            parcelasData,
            valorTotal: finalTotal,
            financeiro: isParcelado,
            qtdParcelas: qtdParcelas,
            prazoParcelas: isParcelado ? (parseInt(document.getElementById('prazoParcelas')?.value) || 30) : null,
            adicionais: Array.from(document.querySelectorAll('#additionalContainer > div')).map(row => ({
                descricao: row.querySelector('.add-desc')?.value?.trim() || 'Adicional',
                valor: parseBr(row.querySelector('.add-val')?.value)
            })).filter(a => a.valor > 0 || (a.descricao && a.descricao !== 'Adicional')),
            descontos: Array.from(document.querySelectorAll('#descontoContainer > div')).map(row => ({
                descricao: row.querySelector('.desc-desc')?.value?.trim() || 'Desconto',
                valor: parseBr(row.querySelector('.desc-val')?.value)
            })).filter(d => d.valor > 0 || (d.descricao && d.descricao !== 'Desconto')),
            observacoes: obsCompraFinal,
            manutencao_os_id: linkedOsId || null,
            manutencao_os_numero: linkedOsNumero || null,
            usuario_registro: (existingCompra && (existingCompra.usuario_registro || existingCompra.responsavel)) ? (existingCompra.usuario_registro || existingCompra.responsavel) : activeUserName,
            created_at: (existingCompra && existingCompra.created_at) ? existingCompra.created_at : new Date().toISOString(),
            usuario_alteracao: editId ? activeUserName : (existingCompra ? existingCompra.usuario_alteracao : null),
            data_alteracao: editId ? new Date().toISOString() : (existingCompra ? existingCompra.data_alteracao : null)
        };

        // Extract maintenance data from items
        const maintRecords = [];
        itemRows.forEach((row, idx) => {
            const typeBtn = row.querySelector('.type-btn.active');
            const isServico = typeBtn?.innerText.trim().toUpperCase() === 'SERVIÇO';
            const isMaintActive = row.querySelector('.maint-control-toggle')?.classList.contains('active');
            
            if (isMaintActive) {
                const itemData = items[idx];
                maintRecords.push({
                    _isOriginal: row.dataset.isOriginal === 'true',
                    veiculo_id: row.querySelector('.item-veiculo').value,
                    tipo_id: row.querySelector('.maint-tipo-id').value,
                    acao_id: row.querySelector('.maint-acao-id').value,
                    km_atual: parseFloat(itemData.maintKm) || 0,
                    controle_proxima_troca: row.querySelector('.maint-controle-troca').value,
                    intervalo_km: parseFloat(itemData.maintIntervaloKm) || null,
                    intervalo_meses: row.querySelector('.maint-intervalo-meses')?.value || null,
                    possui_garantia: row.querySelector('.maint-possui-garantia').value === 'true',
                    meses_garantia: row.querySelector('.maint-meses-garantia')?.value || null,
                    servico_id: isServico ? (row.querySelector('.item-servico-id')?.value || row.querySelector('.item-servico-desc')?.getAttribute('data-servico-id') || null) : null,
                    descricao: isServico ? row.querySelector('.item-servico-desc').value : row.querySelector('.item-produto-search').value,
                    quantidade: parseFloat(itemData.quantidade) || 1,
                    valor_pecas: isServico ? 0 : itemData.valorUnitario * itemData.quantidade,
                    valor_servicos: isServico ? itemData.valorUnitario * itemData.quantidade : 0,
                    observacao: itemData.observacao || '',
                    oficina_id: compraData.fornecedorId 
                });
            }
        });

        if (editId) {
            const oldCompra = existingCompra || compras.find(c => c.id == editId) || { id: editId, numeroNota: numNota };
            if (!hasLinkedStock) {
                console.log("🔄 Revertendo estoque anterior (nota sem itens de estoque vinculados)...");
                const successInv = await rollbackInventory(oldCompra);
                if (!successInv) return;
                await rollbackMaintenance(oldCompra); 
            } else {
                console.log("🔒 Nota com itens já vinculados ao estoque em edição: preservando estoque existente.");
            }
            if (compraData.id && compraData.id !== editId) {
                await rollbackMaintenance({ id: compraData.id });
            }
            const idx = compras.findIndex(item => item.id == editId);
            if (idx !== -1) compras[idx] = compraData;
        } else {
            compras.push(compraData);
        }

        if (supabaseClient) {
            console.log("🌐 Sincronizando com Supabase...");
            
            // 1. Sync the Purchase itself
            try {
                const isUuid = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
                
                const dbCompra = {
                    id: String(compraData.id),
                    data_emissao: compraData.data,
                    numero_nota: compraData.numeroNota,
                    especie_id: isUuid(compraData.especieId) ? compraData.especieId : null,
                    fornecedor_id: isUuid(compraData.fornecedorId) ? compraData.fornecedorId : null,
                    forma_pagamento_id: isUuid(compraData.formaPgtoId) ? compraData.formaPgtoId : null,
                    categoria_id: isUuid(compraData.categoriaId) ? compraData.categoriaId : null,
                    data_vencimento: compraData.vencimento || null,
                    valor_total: compraData.valorTotal,
                    financeiro_parcelado: compraData.financeiro,
                    qtd_parcelas: compraData.qtdParcelas,
                    observacoes: compraData.observacoes,
                    manutencao_os_id: isUuid(compraData.manutencao_os_id) ? compraData.manutencao_os_id : null,
                    manutencao_os_numero: compraData.manutencao_os_numero || null,
                    empresa_id: window.currentEmpresaId || null,
                    usuario_registro: compraData.usuario_registro,
                    usuario_alteracao: compraData.usuario_alteracao || null,
                    data_alteracao: compraData.data_alteracao || null
                };

                console.log("📤 Processando no Supabase:", { isEditing, id: dbCompra.id, numNota: dbCompra.numero_nota });

                let compError = null;
                if (isEditing) {
                    dbCompra.id = formEditId;
                    delete dbCompra.usuario_registro;
                    dbCompra.usuario_alteracao = activeUserName;
                    dbCompra.data_alteracao = new Date().toISOString();

                    console.log("📤 Executando UPDATE explícito na compra existente:", dbCompra);
                    const updateRes = await client.from('compras').update(dbCompra).eq('id', formEditId);
                    compError = updateRes.error;
                    if (compError && compError.message && (compError.message.includes('usuario_alteracao') || compError.message.includes('data_alteracao') || compError.message.includes('manutencao_os_id') || compError.message.includes('manutencao_os_numero'))) {
                        delete dbCompra.usuario_alteracao;
                        delete dbCompra.data_alteracao;
                        delete dbCompra.manutencao_os_id;
                        delete dbCompra.manutencao_os_numero;
                        const retryRes = await client.from('compras').update(dbCompra).eq('id', formEditId);
                        compError = retryRes.error;
                    }
                    if (compError) {
                        console.error("❌ Erro ao atualizar compra:", compError);
                        alert("Erro ao atualizar compra no banco de dados: " + compError.message);
                        return;
                    }
                } else {
                    dbCompra.id = codUnico;
                    dbCompra.usuario_registro = activeUserName;
                    dbCompra.created_at = new Date().toISOString();

                    console.log("📤 Executando INSERT explícito em nova compra:", dbCompra);
                    const insertRes = await client.from('compras').insert([dbCompra]);
                    compError = insertRes.error;
                    if (compError && compError.message && (compError.message.includes('usuario_registro') || compError.message.includes('manutencao_os_id') || compError.message.includes('manutencao_os_numero'))) {
                        delete dbCompra.usuario_registro;
                        delete dbCompra.manutencao_os_id;
                        delete dbCompra.manutencao_os_numero;
                        const retryRes = await client.from('compras').insert([dbCompra]);
                        compError = retryRes.error;
                    }
                    if (compError) {
                        console.error("❌ Erro ao salvar compra:", compError);
                        alert("Erro ao salvar compra no banco de dados: " + compError.message);
                        return;
                    }
                }

                // 2. Sync Items
                await client.from('compra_itens').delete().eq('compra_id', dbCompra.id);
                const dbItems = compraData.itens.map(it => ({
                    compra_id: dbCompra.id,
                    tipo: it.tipo || 'peca',
                    produto: it.produto,
                    marca: it.marca || '',
                    quantidade: it.quantidade,
                    valor_unitario: it.valorUnitario,
                    estoque: it.estoque || false,
                    vinculo_veiculo_id: isUuid(it.veiculoId) ? it.veiculoId : null,
                    vinculo_pessoa: it.pessoa || '',
                    produto_id: isUuid(it.produtoId) ? it.produtoId : null,
                    centro_custo_id: isUuid(it.centroCustoId) ? it.centroCustoId : null,
                    // Maintenance Fields
                    maint_control: it.maintControl || false,
                    maint_tipo_id: isUuid(it.maintTipoId) ? it.maintTipoId : null,
                    maint_acao_id: isUuid(it.maintAcaoId) ? it.maintAcaoId : null,
                    maint_km: parseFloat(it.maintKm) || null,
                    maint_controle: it.maintControle || 'NENHUMA',
                    maint_intervalo_km: parseFloat(it.maintIntervaloKm) || null,
                    maint_intervalo_meses: parseInt(it.maintIntervaloMeses) || null,
                    maint_garantia: it.maintGarantia || false,
                    maint_meses_garantia: parseInt(it.maintMesesGarantia) || null,
                    servico_id: isUuid(it.servico_id) ? it.servico_id : null,
                    observacao: it.observacao || null,
                    empresa_id: window.currentEmpresaId || null
                }));
                if (dbItems.length > 0) {
                    let { error: itemsError } = await client.from('compra_itens').insert(dbItems);
                    if (itemsError && isMissingObservacaoColError(itemsError)) {
                        console.warn('[Compras] Coluna compra_itens.observacao ainda não existe. Execute sql/68_observacao_itens_compra_manutencao.sql.');
                        const fallbackItems = dbItems.map(({ observacao, ...rest }) => rest);
                        const retryRes = await client.from('compra_itens').insert(fallbackItems);
                        itemsError = retryRes.error;
                    }
                    if (itemsError) {
                        console.error("❌ Erro ao salvar itens:", itemsError);
                        alert("Erro ao salvar itens da compra: " + itemsError.message);
                        return; // Stop here if items failed
                    }
                }

                // 3. Sync Additionals & Discounts
                await client.from('compra_adicionais').delete().eq('compra_id', dbCompra.id);
                const dbAdds = [
                    ...(compraData.adicionais || []).map(ad => ({
                        compra_id: dbCompra.id,
                        descricao: ad.descricao,
                        valor: Math.abs(ad.valor),
                        empresa_id: window.currentEmpresaId || null
                    })),
                    ...(compraData.descontos || []).map(d => ({
                        compra_id: dbCompra.id,
                        descricao: d.descricao.startsWith('[DESCONTO]') ? d.descricao : `[DESCONTO] ${d.descricao}`,
                        valor: -Math.abs(d.valor),
                        empresa_id: window.currentEmpresaId || null
                    }))
                ];
                if (dbAdds.length > 0) {
                    const { error: addsError } = await client.from('compra_adicionais').insert(dbAdds);
                    if (addsError) console.error("❌ Erro adicionais/descontos:", addsError);
                }

                // 4. Sync Installments
                await client.from('compra_parcelas').delete().eq('compra_id', dbCompra.id);
                const dbParcs = (compraData.parcelasData || []).map((p, idx) => ({
                    compra_id: dbCompra.id,
                    numero_parcela: idx + 1,
                    data_vencimento: p.data,
                    valor: p.valor,
                    status: 'PENDENTE',
                    empresa_id: window.currentEmpresaId || null
                }));
                if (dbParcs.length > 0) {
                    const { error: parcsError } = await client.from('compra_parcelas').insert(dbParcs);
                    if (parcsError) console.error("❌ Erro parcelas:", parcsError);
                }

            } catch (err) {
                console.error("❌ Erro crítico ao sincronizar compra:", err);
                alert("Ocorreu um erro ao salvar o registro da compra: " + err.message);
            }

            const fornObj = config.fornecedores.find(f => f.id == compraData.fornecedorId) || {};
            const fornNome = fornObj.nome || 'Fornecedor';
    
            if (editId && hasLinkedStock) {
                console.log("🔒 Nota em edição com estoque já movimentado: mantendo movimentações e saldos existentes para itens anteriores.");
                // Se o número da nota ou fornecedor mudou, atualizamos o motivo da entrada original no estoque para manter a rastreabilidade perfeita
                if (existingCompra && (compraData.numeroNota !== existingCompra.numeroNota || compraData.fornecedorId !== existingCompra.fornecedorId)) {
                    for (const it of oldExistingItems) {
                        if (it.estoque && it.produtoId) {
                            try {
                                const newMotivo = `COMPRA: Nota #${compraData.numeroNota} | ${fornNome}`;
                                const oldNum = existingCompra.numeroNota || numNota;
                                await client.from('estoque_movimentacoes')
                                    .update({ motivo: newMotivo })
                                    .eq('item_id', it.produtoId)
                                    .eq('tipo', 'ENTRADA')
                                    .ilike('motivo', `COMPRA: Nota #${oldNum}%`);
                                console.log(`✅ Motivo no histórico do estoque atualizado para o item ${it.produtoId}: ${newMotivo}`);
                            } catch (err) {
                                console.warn("⚠️ Não foi possível atualizar motivo no histórico do estoque:", err);
                            }
                        }
                    }
                }

                // PROCESSAR NOVOS ITENS ADICIONADOS À NOTA
                const newlyAddedItems = compraData.itens.slice(oldExistingItems.length);
                if (newlyAddedItems.length > 0) {
                    console.log(`📦 Processando ${newlyAddedItems.length} novo(s) item(ns) adicionado(s) à nota existente...`);
                    for (const it of newlyAddedItems) {
                        if (it.estoque && it.produtoId) {
                            try {
                                const activeUser = (window.currentUserAccess?.nome_completo || window.currentUserAccess?.nome || window.currentUser?.email || localStorage.getItem('user_email') || 'SISTEMA COMPRAS').toUpperCase();
                                await client.from('estoque_movimentacoes').insert([{
                                    item_id: it.produtoId,
                                    tipo: 'ENTRADA',
                                    quantidade: it.quantidade,
                                    motivo: `COMPRA: Nota #${compraData.numeroNota} | ${fornNome}`,
                                    responsavel: activeUser,
                                    valor_unitario: it.valorUnitario,
                                    data: new Date().toISOString(),
                                    empresa_id: window.currentEmpresaId || null
                                }]);

                                const { data: prod } = await client.from('estoque').select('estoque_atual, valor_custo, valor_venda').eq('id', it.produtoId).single();
                                if (prod) {
                                    const prevStock = parseFloat(prod.estoque_atual) || 0;
                                    const qtyIn = parseFloat(it.quantidade) || 0;
                                    const unitIn = parseFloat(it.valorUnitario) || 0;
                                    const vendaIn = (parseFloat(it.valorVenda) > 0) ? parseFloat(it.valorVenda) : unitIn;
                                    const newStock = prevStock + qtyIn;
                                    const newCusto = calculateWeightedAveragePrice(prevStock, prod.valor_custo, qtyIn, unitIn);
                                    const newVenda = calculateWeightedAveragePrice(prevStock, prod.valor_venda, qtyIn, vendaIn);

                                    await client.from('estoque').update({ 
                                        estoque_atual: newStock,
                                        valor_custo: newCusto,
                                        valor_venda: newVenda
                                    }).eq('id', it.produtoId);

                                    [inventoryProducts, config.produtos].forEach(list => {
                                        const memProd = (list || []).find(p => String(p.id) === String(it.produtoId));
                                        if (memProd) {
                                            memProd.estoque_atual = newStock;
                                            memProd.valor_custo = newCusto;
                                            memProd.valor_venda = newVenda;
                                        }
                                    });
                                    console.log(`✅ Estoque incrementado (média ponderada) para novo item ${it.produtoId}: +${qtyIn} (Saldo: ${newStock}, Custo: ${newCusto}, Venda: ${newVenda})`);
                                }
                            } catch (err) { console.error("❌ Erro Supabase Novo Item Estoque:", err); }
                        }
                    }
                }

                // Atualiza valor_custo, valor_venda e ajusta estoque nos itens originais que tiveram qty/unit/venda alterados
                for (let i = 0; i < Math.min(oldExistingItems.length, finalItens.length); i++) {
                    const orig = oldExistingItems[i];
                    const updated = finalItens[i];
                    if (!orig || !updated || !updated.produtoId) continue;
                    const qtdChanged = updated.quantidade !== orig.quantidade;
                    const unitChanged = updated.valorUnitario !== orig.valorUnitario;
                    const vendaChanged = updated.valorVenda !== orig.valorVenda;
                    if (unitChanged || vendaChanged) {
                        try {
                            const patch = {};
                            if (unitChanged) patch.valor_custo = updated.valorUnitario;
                            if (vendaChanged) patch.valor_venda = updated.valorVenda;
                            await client.from('estoque').update(patch).eq('id', updated.produtoId);
                            console.log(`✅ Preços atualizados no estoque para produto ${updated.produtoId}:`, patch);
                        } catch (err) { console.warn('⚠️ Não foi possível atualizar preços no estoque:', err); }
                    }

                    // Se a quantidade mudou e o item está vinculado ao estoque, registrar movimentação de ajuste e atualizar estoque_atual
                    if (qtdChanged && (updated.estoque || orig.estoque)) {
                        try {
                            const diff = (parseFloat(updated.quantidade) || 0) - (parseFloat(orig.quantidade) || 0);
                            if (Math.abs(diff) > 0.0001) {
                                const activeUser = (window.currentUserAccess?.nome_completo || window.currentUserAccess?.nome || window.currentUser?.email || localStorage.getItem('user_email') || 'SISTEMA COMPRAS').toUpperCase();
                                const tipoMov = diff > 0 ? 'ENTRADA' : 'ESTORNO';
                                const qtdMov = Math.abs(diff);
                                const motivoAjuste = `[AJUSTE DE NOTA #${compraData.numeroNota}]: ${diff > 0 ? `Correção de quantidade (+${diff})` : `Redução de quantidade (-${qtdMov})`}`;
                                
                                await client.from('estoque_movimentacoes').insert([{
                                    item_id: updated.produtoId,
                                    tipo: tipoMov,
                                    quantidade: qtdMov,
                                    motivo: motivoAjuste,
                                    responsavel: activeUser,
                                    valor_unitario: updated.valorUnitario,
                                    data: new Date().toISOString(),
                                    empresa_id: window.currentEmpresaId || null
                                }]);

                                const { data: prod } = await client.from('estoque').select('estoque_atual').eq('id', updated.produtoId).single();
                                if (prod) {
                                    const newStock = (parseFloat(prod.estoque_atual) || 0) + diff;
                                    await client.from('estoque').update({
                                        estoque_atual: newStock
                                    }).eq('id', updated.produtoId);
                                    console.log(`✅ Estoque ajustado por alteração de quantidade na Nota #${compraData.numeroNota} para produto ${updated.produtoId}: diff ${diff} (Novo saldo: ${newStock})`);
                                }
                            }
                        } catch (errQtd) {
                            console.error("❌ Erro ao registrar ajuste de quantidade no estoque:", errQtd);
                        }
                    }
                }
            } else {
                for (const it of compraData.itens) {
                    if (it.estoque && it.produtoId) {
                        try {
                            const activeUser = (window.currentUserAccess?.nome_completo || window.currentUserAccess?.nome || window.currentUser?.email || localStorage.getItem('user_email') || 'SISTEMA COMPRAS').toUpperCase();
                            await client.from('estoque_movimentacoes').insert([{
                                item_id: it.produtoId,
                                tipo: 'ENTRADA',
                                quantidade: it.quantidade,
                                motivo: `COMPRA: Nota #${compraData.numeroNota} | ${fornNome}`,
                                responsavel: activeUser,
                                valor_unitario: it.valorUnitario,
                                data: new Date().toISOString(),
                                empresa_id: window.currentEmpresaId || null
                            }]);

                            const { data: prod } = await client.from('estoque').select('estoque_atual, valor_custo, valor_venda').eq('id', it.produtoId).single();
                            if (prod) {
                                const prevStock = parseFloat(prod.estoque_atual) || 0;
                                const qtyIn = parseFloat(it.quantidade) || 0;
                                const unitIn = parseFloat(it.valorUnitario) || 0;
                                const vendaIn = (parseFloat(it.valorVenda) > 0) ? parseFloat(it.valorVenda) : unitIn;
                                const newStock = prevStock + qtyIn;
                                const newCusto = calculateWeightedAveragePrice(prevStock, prod.valor_custo, qtyIn, unitIn);
                                const newVenda = calculateWeightedAveragePrice(prevStock, prod.valor_venda, qtyIn, vendaIn);

                                await client.from('estoque').update({ 
                                    estoque_atual: newStock,
                                    valor_custo: newCusto,
                                    valor_venda: newVenda
                                }).eq('id', it.produtoId);

                                [inventoryProducts, config.produtos].forEach(list => {
                                    const memProd = (list || []).find(p => String(p.id) === String(it.produtoId));
                                    if (memProd) {
                                        memProd.estoque_atual = newStock;
                                        memProd.valor_custo = newCusto;
                                        memProd.valor_venda = newVenda;
                                    }
                                });
                            }
                        } catch (err) { console.error("❌ Erro Supabase Item:", err); }
                    }
                }
            }

            // --- INTEGRATION: GENERATE INDIVIDUAL TIRES (PNEUS) FROM COMPRA ---
            const targetPneuItems = editId
                ? compraData.itens.slice(oldExistingItems.length)
                : compraData.itens;
            if (targetPneuItems.some(it => it.gerarPneus && it.tipo !== 'servico')) {
                await generatePneusFromCompra(client, compraData.id, compraData, fornNome, targetPneuItems);
            }

            // --- INTEGRATION: CREATE MAINTENANCE RECORDS ---
            const targetMaintRecords = (editId && hasLinkedStock)
                ? maintRecords.filter(m => !m._isOriginal)
                : maintRecords;

            const newlyCreatedMaintIds = [];

            if (targetMaintRecords.length > 0) {
                console.log(`🛠️ Criando registros de manutenção (${targetMaintRecords.length} registro(s))...`);
                for (const m of targetMaintRecords) {
                    try {
                        const isUuid = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
                        
                        const vehOk = isUuid(m.veiculo_id);
                        const fornOk = isUuid(fornObj.id || m.oficina_id);

                        if (!vehOk || !fornOk) {
                            const motivo = !vehOk ? `o Veículo (${m.veiculo_id})` : `o Fornecedor (${fornObj.id || m.oficina_id})`;
                            console.warn("⚠️ Pulando integração de manutenção: ID não é um UUID válido.", { veiculo: m.veiculo_id, oficina: fornObj.id || m.oficina_id });
                            alert(`⚠️ Atenção: O item "${m.descricao}" não pôde ser integrado à Manutenção porque ${motivo} é um cadastro local (não sincronizado com a nuvem).`);
                            continue;
                        }

                        const typeObj = maintTypes.find(t => t.id == m.tipo_id);
                        const typeDesc = typeObj ? typeObj.descricao.toUpperCase() : 'CORRETIVA';

                        // Previne duplicidade se este item desta mesma compra já foi registrado
                        const purchaseTag = `[ID:${compraData.id}]`;
                        const { data: existingSameItem } = await client
                            .from('manutencao_itens')
                            .select('id, manutencao_id, manutencoes!inner(veiculo_id)')
                            .ilike('descricao', `%${purchaseTag}%`)
                            .ilike('descricao', `%${m.descricao.trim()}%`)
                            .eq('manutencoes.veiculo_id', m.veiculo_id)
                            .limit(1);

                        if (existingSameItem && existingSameItem.length > 0) {
                            console.log(`⚠️ Item de manutenção já registrado para esta compra (${purchaseTag} ${m.descricao}). Ignorando duplicação.`);
                            newlyCreatedMaintIds.push(existingSameItem[0].manutencao_id);
                            continue;
                        }

                        // 1. Insert main maintenance record
                        const { data: newMaint, error: maintError } = await client.from('manutencoes').insert([{
                            veiculo_id: m.veiculo_id,
                            oficina_id: fornObj.id || m.oficina_id,
                            tipo_id: m.tipo_id || null,
                            data: compraData.data,
                            km_atual: parseFloat(m.km_atual) || 0,
                            status: 'PENDENTE', // Permanece PENDENTE pois é a última troca e controla a próxima
                            empresa_id: window.currentEmpresaId || null
                        }]).select().single();

                        if (maintError) {
                            console.error("❌ Erro ao criar cabeçalho de manutenção:", maintError);
                            alert("Erro ao criar registro de manutenção: " + maintError.message);
                            continue;
                        }

                        // 2. Insert maintenance item
                        if (newMaint) {
                            newlyCreatedMaintIds.push(newMaint.id);
                            const currentKm = parseFloat(m.km_atual) || 0;
                            const intervalKm = parseFloat(m.intervalo_km) || 0;
                            const intervalMonths = parseInt(m.intervalo_meses) || 0;
                            const warrantyMonths = parseInt(m.meses_garantia) || 0;

                            const proxima_troca_km = m.controle_proxima_troca === 'KM' ? (currentKm + intervalKm) : null;
                            
                            let proxima_troca_data = null;
                            if (m.controle_proxima_troca === 'DATA' && intervalMonths > 0) {
                                const baseDate = new Date(compraData.data);
                                baseDate.setMonth(baseDate.getMonth() + intervalMonths);
                                proxima_troca_data = baseDate.toISOString().split('T')[0];
                            }

                            let vencimento_garantia = null;
                            if (m.possui_garantia && warrantyMonths > 0) {
                                const baseDate = new Date(compraData.data);
                                baseDate.setMonth(baseDate.getMonth() + warrantyMonths);
                                vencimento_garantia = baseDate.toISOString().split('T')[0];
                            }

                            // Identifica servico_id
                            let matchedServicoId = m.servico_id || null;
                            if (!matchedServicoId && m.descricao && (window.manutencaoServicos || []).length > 0) {
                                const cleanD = m.descricao.trim().toUpperCase();
                                const foundS = window.manutencaoServicos.find(s => s.descricao.trim().toUpperCase() === cleanD);
                                if (foundS) matchedServicoId = foundS.id;
                            }
                            m.servico_id = matchedServicoId;

                            const itemPayload = {
                                manutencao_id: newMaint.id,
                                servico_id: matchedServicoId,
                                acao_id: m.acao_id || null,
                                descricao: `[ID:${compraData.id}] ${m.descricao}`,
                                valor_pecas: 0,
                                valor_servicos: parseFloat(m.valor_servicos) || 0,
                                possui_garantia: m.possui_garantia,
                                meses_garantia: warrantyMonths || null,
                                vencimento_garantia: vencimento_garantia,
                                origem_garantia: 'OFICINA',
                                origem_garantia_fornecedor_id: fornObj.id || m.oficina_id,
                                controle_proxima_troca: m.controle_proxima_troca,
                                intervalo_km: intervalKm || null,
                                intervalo_meses: intervalMonths || null,
                                proxima_troca_km: proxima_troca_km,
                                proxima_troca_data: proxima_troca_data,
                                observacao: m.observacao || null
                            };

                            let { error: itemError } = await client.from('manutencao_itens').insert([itemPayload]);
                            if (itemError && isMissingObservacaoColError(itemError)) {
                                console.warn('[Compras -> Manutenção] Coluna manutencao_itens.observacao ainda não existe. Execute sql/68_observacao_itens_compra_manutencao.sql.');
                                const { observacao, ...fallbackPayload } = itemPayload;
                                const retryMaint = await client.from('manutencao_itens').insert([fallbackPayload]);
                                itemError = retryMaint.error;
                            }

                            if (itemError) {
                                console.error("❌ Erro ao criar item de manutenção:", itemError);
                                alert("Erro ao criar detalhe da manutenção: " + itemError.message);
                                try {
                                    await client.from('manutencoes').delete().eq('id', newMaint.id);
                                } catch (delErr) {
                                    console.warn("Aviso ao limpar cabeçalho órfão de manutenção:", delErr);
                                }
                            } else {
                                // Atualiza dados de controle e proxima troca no cabeçalho da manutenção
                                await client.from('manutencoes').update({
                                    proxima_troca_km: proxima_troca_km || null,
                                    controle_proxima_troca: m.controle_proxima_troca || 'NENHUMA',
                                    intervalo_km: intervalKm || null,
                                    intervalo_meses: intervalMonths || null
                                }).eq('id', newMaint.id);
                            }
                        }
                    } catch (err) {
                        console.error("❌ Erro inesperado na manutenção:", err);
                    }
                }
            }

            // --- AUTO-CONCLUSAO DE MANUTENCOES ANTERIORES DO MESMO VEICULO E SERVICO ---
            if (targetMaintRecords.length > 0) {
                try {
                    // Agrupa servicos por veiculo
                    const servicesByVeh = {};
                    targetMaintRecords.forEach(rec => {
                        if (!rec.veiculo_id) return;
                        if (!servicesByVeh[rec.veiculo_id]) {
                            servicesByVeh[rec.veiculo_id] = {
                                km: rec.km_atual || 0,
                                services: []
                            };
                        }
                        servicesByVeh[rec.veiculo_id].services.push({
                            id: rec.servico_id || null,
                            descricao: rec.descricao || ''
                        });
                    });

                    for (const vId of Object.keys(servicesByVeh)) {
                        const grp = servicesByVeh[vId];
                        const servicoIds = grp.services.map(s => s.id).filter(Boolean);
                        const cleanNames = grp.services.map(s => (s.descricao || '').replace(/\[ID:[^\]]+\]\s*/i, '').trim().toUpperCase()).filter(Boolean);

                        let closeQuery = client
                            .from('manutencoes')
                            .select(`
                                id, data, km_atual, status,
                                manutencao_itens ( id, servico_id, descricao )
                            `)
                            .eq('veiculo_id', vId)
                            .neq('status', 'CONCLUIDO');

                        if (newlyCreatedMaintIds.length > 0) {
                            closeQuery = closeQuery.not('id', 'in', `(${newlyCreatedMaintIds.join(',')})`);
                        }

                        const { data: maintsToClose, error: closeErr } = await closeQuery;

                        if (closeErr) {
                            console.warn('[Compras -> Manutenção] Erro ao buscar OS anteriores para baixa:', closeErr);
                            continue;
                        }

                        if (maintsToClose && maintsToClose.length > 0) {
                            const idsToComplete = [];
                            maintsToClose.forEach(m => {
                                // Trava 1: Nunca conclui os registros recém-criados
                                if (newlyCreatedMaintIds.includes(m.id)) return;

                                const items = m.manutencao_itens || [];

                                // Trava 2: Nunca conclui registros vinculados a esta mesma compra
                                const isSamePurchase = items.some(it => {
                                    const d = it.descricao || '';
                                    return compraData.id && d.includes(`[ID:${compraData.id}]`);
                                });
                                if (isSamePurchase) return;

                                // Trava 3: Conclui apenas registros estritamente anteriores (data anterior, ou mesma data com KM inferior)
                                const isStrictlyOlderDate = compraData.data && m.data && m.data < compraData.data;
                                const isSameDatePosteriorKm = compraData.data && m.data && m.data === compraData.data && grp.km && m.km_atual && parseFloat(grp.km) > parseFloat(m.km_atual);
                                const isPosterior = isStrictlyOlderDate || isSameDatePosteriorKm;
                                if (!isPosterior) return;

                                // Trava 4: Match do serviço (por servico_id ou descrição)
                                const match = items.some(it => {
                                    if (it.servico_id && servicoIds.includes(it.servico_id)) return true;
                                    if (it.descricao) {
                                        const cleanDesc = it.descricao.replace(/\[ID:[^\]]+\]\s*/i, '').trim().toUpperCase();
                                        if (cleanNames.some(cn => cn === cleanDesc || cleanDesc.includes(cn) || cn.includes(cleanDesc))) return true;
                                    }
                                    return false;
                                });

                                if (match && !idsToComplete.includes(m.id)) {
                                    idsToComplete.push(m.id);
                                }
                            });

                            if (idsToComplete.length > 0) {
                                console.log(`[Compras -> Manutenção] Concluindo automaticamente ${idsToComplete.length} OS(s) anterior(es) do veículo:`, idsToComplete);
                                await client
                                    .from('manutencoes')
                                    .update({
                                        status: 'CONCLUIDO',
                                        autorizacao_motivo: `Concluído automaticamente pela Nota #${compraData.numeroNota || compraData.id}`,
                                        autorizado_em: new Date().toISOString()
                                    })
                                    .in('id', idsToComplete);
                            }
                        }
                    }
                } catch (autoMaintErr) {
                    console.warn('[Compras] Aviso ao concluir manutenções anteriores:', autoMaintErr);
                }
            }

            // --- INTEGRAÇÃO BAIXA DE O.S. DE MANUTENÇÃO (PARCIAL OU TOTAL POR ITEM) ---
            try {
                const savedCompraId = String(compraData.id);
                const savedNotaStr = String(compraData.numeroNota || savedCompraId);
                const nowIso = new Date().toISOString();
                const userDisplay = typeof getCurrentUserDisplayName === 'function' ? getCurrentUserDisplayName() : 'Sistema';

                const recomputeAndSaveOsHeader = async (osIdToRecalc, fallbackCompraId = null, fallbackNota = null) => {
                    const { data: osHead } = await client.from('manutencao_ordens_servico').select('id, status, compra_id, numero_nota, faturada_em').eq('id', osIdToRecalc).maybeSingle();
                    const { data: allItems, error: itemsErr } = await client.from('manutencao_os_itens').select('id, status, compra_id, numero_nota, manutencao_origem_id').eq('os_id', osIdToRecalc);
                    if (itemsErr) throw itemsErr;

                    const computedStatus = computeOsStatusFromItems(allItems || [], osHead?.status || 'ABERTA');
                    const fatItems = (allItems || []).filter(i => String(i.status || '').toUpperCase() === 'FATURADO');
                    const notasMerged = fatItems.reduce((acc, i) => mergeOsNotaNumbers(acc, i.numero_nota), null) || (computedStatus === 'FATURADA' ? fallbackNota : null);
                    const lastCompraId = fatItems.length > 0 ? (fallbackCompraId || fatItems[fatItems.length - 1].compra_id || null) : null;

                    const updPayload = {
                        status: computedStatus,
                        compra_id: lastCompraId,
                        numero_nota: notasMerged,
                        faturada_em: (computedStatus === 'FATURADA' || computedStatus === 'PARCIAL') ? (osHead?.faturada_em || nowIso) : null,
                        updated_at: nowIso
                    };
                    const { error: uErr } = await client.from('manutencao_ordens_servico').update(updPayload).eq('id', osIdToRecalc);
                    if (uErr) throw uErr;
                    return { computedStatus, allItems: allItems || [] };
                };

                // Se desvinculou uma O.S. anterior na edição, estorna somente os itens vinculados a ESTA compra
                if (prevEditedCompraOsId && String(prevEditedCompraOsId) !== String(linkedOsId || '')) {
                    const { data: prevLinkedItems, error: prevSelErr } = await client
                        .from('manutencao_os_itens')
                        .select('id')
                        .eq('os_id', prevEditedCompraOsId)
                        .eq('compra_id', savedCompraId);
                    if (prevSelErr && isOsPartialSchemaMissing(prevSelErr)) {
                        await client.from('manutencao_ordens_servico').update({
                            status: 'ABERTA', compra_id: null, numero_nota: null, faturada_em: null, updated_at: nowIso
                        }).eq('id', prevEditedCompraOsId);
                    } else if (!prevSelErr) {
                        if (prevLinkedItems && prevLinkedItems.length > 0) {
                            await client.from('manutencao_os_itens').update({
                                status: 'PENDENTE', compra_id: null, numero_nota: null, concluido_em: null, concluido_por: null
                            }).in('id', prevLinkedItems.map(x => x.id));
                        }
                        await recomputeAndSaveOsHeader(prevEditedCompraOsId);
                    }
                }

                if (linkedOsId) {
                    const { data: osAllItems, error: osItemsFetchErr } = await client
                        .from('manutencao_os_itens')
                        .select('*')
                        .eq('os_id', linkedOsId);

                    if (osItemsFetchErr && isOsPartialSchemaMissing(osItemsFetchErr)) {
                        // Fallback legado caso SQL 66 ainda não tenha sido aplicado
                        await client.from('manutencao_ordens_servico').update({
                            status: 'FATURADA',
                            compra_id: savedCompraId,
                            numero_nota: savedNotaStr,
                            faturada_em: nowIso,
                            updated_at: nowIso
                        }).eq('id', linkedOsId);
                    } else if (!osItemsFetchErr) {
                        const osItemsArr = osAllItems || [];
                        const normTxt = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
                        const explicitIds = Array.from(new Set(
                            (compraData.itens || []).map(it => it.osItemId).filter(Boolean).map(String)
                        ));

                        let matchedOsItems = [];
                        if (explicitIds.length > 0) {
                            matchedOsItems = osItemsArr.filter(it => explicitIds.includes(String(it.id)));
                        } else {
                            // Compatibilidade: nota vinculada manualmente sem importar via O.S.
                            const usedIds = new Set();
                            (compraData.itens || []).forEach(ci => {
                                const ciDesc = normTxt(ci.descricaoServico || ci.produto);
                                const hit = osItemsArr.find(oi =>
                                    !usedIds.has(String(oi.id)) &&
                                    (isOsItemPending(oi) || String(oi.compra_id || '') === savedCompraId) &&
                                    ((ci.servico_id && oi.servico_id && String(ci.servico_id) === String(oi.servico_id)) ||
                                     (ciDesc && normTxt(oi.descricao) === ciDesc))
                                );
                                if (hit) {
                                    usedIds.add(String(hit.id));
                                    matchedOsItems.push(hit);
                                }
                            });
                        }

                        const matchedIds = matchedOsItems.map(x => String(x.id));

                        // Se editando a mesma compra e algum item saiu da nota, devolve esse item para PENDENTE
                        const previouslyByThisCompra = osItemsArr
                            .filter(oi => String(oi.compra_id || '') === savedCompraId && !matchedIds.includes(String(oi.id)))
                            .map(oi => oi.id);
                        if (previouslyByThisCompra.length > 0) {
                            await client.from('manutencao_os_itens').update({
                                status: 'PENDENTE', compra_id: null, numero_nota: null, concluido_em: null, concluido_por: null
                            }).in('id', previouslyByThisCompra);
                        }

                        if (matchedIds.length > 0) {
                            const { error: fatItErr } = await client.from('manutencao_os_itens').update({
                                status: 'FATURADO',
                                compra_id: savedCompraId,
                                numero_nota: savedNotaStr,
                                concluido_em: nowIso,
                                concluido_por: userDisplay
                            }).in('id', matchedIds);
                            if (fatItErr) {
                                console.error('[Compras -> O.S.] Erro ao faturar itens da O.S.:', fatItErr);
                                if (isOsPartialSchemaMissing(fatItErr)) {
                                    await client.from('manutencao_ordens_servico').update({
                                        status: 'FATURADA', compra_id: savedCompraId, numero_nota: savedNotaStr, faturada_em: nowIso, updated_at: nowIso
                                    }).eq('id', linkedOsId);
                                }
                            } else {
                                // Concluir somente as manutenções agendadas originadoras dos itens baixados
                                const origemIds = Array.from(new Set(
                                    matchedOsItems.map(x => x.manutencao_origem_id).filter(Boolean).map(String)
                                ));
                                if (origemIds.length > 0) {
                                    await client.from('manutencoes')
                                        .update({
                                            status: 'CONCLUIDO',
                                            autorizacao_motivo: `Concluído automaticamente pelo faturamento da ${linkedOsNumero || 'O.S.'} (Nota #${savedNotaStr})`,
                                            autorizado_em: nowIso
                                        })
                                        .in('id', origemIds)
                                        .eq('status', 'AGENDADO');
                                }
                                await recomputeAndSaveOsHeader(linkedOsId, savedCompraId, savedNotaStr);
                            }
                        } else {
                            // Nenhum item da nota correspondeu aos itens da O.S.: apenas recalcula cabeçalho
                            await recomputeAndSaveOsHeader(linkedOsId);
                        }
                    }
                }
            } catch (osSyncErr) {
                console.warn('[Compras -> O.S.] Aviso ao atualizar status da O.S.:', osSyncErr);
            }

            alert("✅ Compra e manutenção sincronizadas com sucesso!");
        }

        if (typeof window.registrarLog === 'function') {
            const savedId = String(compraData.id || '');
            const fornNomeLog = (config.fornecedores.find(f => f.id == compraData.fornecedorId) || {}).nome || 'Fornecedor';
            const itemsCount = (compraData.itens || []).length;
            const parcCount = compraData.financeiro ? (compraData.qtdParcelas || 1) : 1;
            const valLog = parseFloat(compraData.valorTotal || 0).toFixed(2);
            const mismatchLogSuffix = parcelasMismatchAudit
                ? ` | DIVERGÊNCIA DE PARCELAS AUTORIZADA POR CÓDIGO: Itens R$ ${parcelasMismatchAudit.totalItens.toFixed(2)} vs Parcelas R$ ${parcelasMismatchAudit.totalParcelas.toFixed(2)} (Diferença: ${parcelasMismatchAudit.diferenca > 0 ? '+' : '-'}R$ ${Math.abs(parcelasMismatchAudit.diferenca).toFixed(2)}) — Valor Total ajustado para R$ ${parcelasMismatchAudit.totalParcelas.toFixed(2)}`
                : '';
            if (!isEditing) {
                window.registrarLog('compras', 'INCLUSÃO', `DETALHE: [ID: ${savedId}] [NF: ${compraData.numeroNota || 'S/N'}] Lançou nota fiscal - Fornecedor: ${fornNomeLog} | Valor: R$ ${valLog} | Itens: ${itemsCount} | Parcelas: ${parcCount}${mismatchLogSuffix}`);
            } else {
                const diffs = [];
                if (prevCompraSnapshot) {
                    if (String(prevCompraSnapshot.numeroNota) !== String(compraData.numeroNota)) {
                        diffs.push(`Nº Nota: ${prevCompraSnapshot.numeroNota || 'S/N'} -> ${compraData.numeroNota || 'S/N'}`);
                    }
                    if (String(prevCompraSnapshot.data) !== String(compraData.data)) {
                        diffs.push(`Emissão: ${formatDateBR(prevCompraSnapshot.data)} -> ${formatDateBR(compraData.data)}`);
                    }
                    if (String(prevCompraSnapshot.fornecedorId) !== String(compraData.fornecedorId)) {
                        const prevForn = (config.fornecedores.find(f => f.id == prevCompraSnapshot.fornecedorId) || {}).nome || 'N/I';
                        diffs.push(`Fornecedor: ${prevForn} -> ${fornNomeLog}`);
                    }
                    if (Math.abs(prevCompraSnapshot.valorTotal - parseFloat(compraData.valorTotal || 0)) > 0.01) {
                        diffs.push(`Valor: R$ ${prevCompraSnapshot.valorTotal.toFixed(2)} -> R$ ${valLog}`);
                    }
                    if (prevCompraSnapshot.itensCount !== itemsCount) {
                        diffs.push(`Itens: ${prevCompraSnapshot.itensCount} -> ${itemsCount}`);
                    }
                    if (prevCompraSnapshot.qtdParcelas !== parcCount) {
                        diffs.push(`Parcelas: ${prevCompraSnapshot.qtdParcelas}x -> ${parcCount}x`);
                    }
                }
                const diffsText = diffs.length > 0 ? diffs.join(' | ') : 'Atualizou dados/itens da nota';
                window.registrarLog('compras', 'ALTERAÇÃO', `DETALHE: [ID: ${savedId}] [NF: ${compraData.numeroNota || 'S/N'}] Alterou nota fiscal - ${diffsText} (Fornecedor: ${fornNomeLog} | Valor: R$ ${valLog})${mismatchLogSuffix}`);
            }
        }

        console.log("✅ FIM DO PROCESSO!");
        closeCompraModal();
        renderCompras();
        updateDashboard();

    } catch (error) {
        console.error("🔴 ERRO CRÍTICO NO SALVAMENTO:", error);
        alert("Erro crítico: " + error.message);
    } finally {
        window.isSavingCompra = false;
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.style.opacity = '';
            submitBtn.style.pointerEvents = '';
            submitBtn.innerText = originalBtnText || 'SALVAR COMPRA (CTRL+ENTER)';
        }
    }
}

async function rollbackInventory(compra) {
    if (!supabaseClient) return true;
    
    console.log("🔍 Iniciando rollback para nota:", compra.numeroNota);
    for (const it of (compra.items || compra.itens || [])) {
        if (it.estoque && it.produtoId) {
            try {
                const { data: movements, error: mvError } = await supabaseClient
                    .from('estoque_movimentacoes')
                    .select('*')
                    .eq('item_id', it.produtoId)
                    .ilike('motivo', `COMPRA: Nota #${compra.numeroNota}%`)
                    .eq('tipo', 'ENTRADA')
                    .order('created_at', { ascending: false })
                    .limit(1);

                if (mvError) throw mvError;
                
                console.log(`🔍 Rollback: ${movements?.length || 0} movimentos encontrados para o item ${it.produtoId}`);
                if (movements && movements.length > 0) {
                    const entryMv = movements[0];

                    const { data: laterMvs, error: laterError } = await supabaseClient
                        .from('estoque_movimentacoes')
                        .select('id, tipo, motivo')
                        .eq('item_id', it.produtoId)
                        .gt('created_at', entryMv.created_at)
                        .eq('tipo', 'SAIDA');

                    if (laterError) throw laterError;

                    if (laterMvs && laterMvs.length > 0) {
                        alert(`BLOQUEIO DE SEGURANÇA: O produto "${it.produtoNome || 'Item'}" já possui saídas registradas após esta entrada. Não é possível alterar/excluir esta nota sem remover as saídas primeiro.`);
                        return false;
                    }

                    await supabaseClient.from('estoque_movimentacoes').insert([{
                        item_id: it.produtoId,
                        tipo: 'ESTORNO',
                        quantidade: parseFloat(it.quantidade),
                        motivo: `AJUSTE/EDIÇÃO NOTA: #${compra.numeroNota}`,
                        responsavel: 'SISTEMA COMPRAS (REVERSÃO)',
                        valor_unitario: parseFloat(it.valorUnitario),
                        data: new Date().toISOString()
                    }]);

                    const { data: prod } = await supabaseClient.from('estoque').select('estoque_atual').eq('id', it.produtoId).single();
                    if (prod) {
                        const rolledBackStock = (parseFloat(prod.estoque_atual) || 0) - parseFloat(it.quantidade);
                        await supabaseClient.from('estoque').update({ estoque_atual: rolledBackStock }).eq('id', it.produtoId);
                    }
                }
            } catch (err) {
                console.error("❌ Erro Rollback Item:", err);
            }
        }
    }
    return true;
}

async function rollbackMaintenance(compra) {
    const client = window.authClient || supabaseClient;
    if (!client || !compra || !compra.id) return true;
    
    console.log("🔍 Limpando manutenções anteriores da nota ID:", compra.id);
    try {
        const rawId = String(compra.id).trim();

        // 1. Busca itens vinculados a esta compra diretamente no Supabase por tag
        const { data: matchedItems, error: itemError } = await client
            .from('manutencao_itens')
            .select('id, manutencao_id, descricao')
            .ilike('descricao', `%ID:${rawId}%`);

        if (itemError) {
            console.warn("⚠️ Aviso ao buscar itens de manutenção para rollback:", itemError);
        }

        if (matchedItems && matchedItems.length > 0) {
            const maintIds = [...new Set(matchedItems.map(it => it.manutencao_id).filter(Boolean))];
            
            // Delete items
            const { error: delItemErr } = await client.from('manutencao_itens').delete().in('id', matchedItems.map(it => it.id));
            if (delItemErr) {
                console.error("❌ Erro ao deletar itens de manutenção:", delItemErr);
            }
            
            // Delete parent maintenance if they have no more items
            for (const mId of maintIds) {
                const { data: remaining } = await client.from('manutencao_itens').select('id').eq('manutencao_id', mId).limit(1);
                if (!remaining || remaining.length === 0) {
                    await client.from('manutencoes').delete().eq('id', mId);
                }
            }
            console.log(`✅ ${matchedItems.length} itens de manutenção vinculados à compra ${compra.id} removidos.`);
        }
    } catch (err) {
        console.error("❌ Erro ao limpar manutenções:", err);
    }
    return true;
}

window._isTableResizing = false;
window._justFinishedResizing = false;

function makeTableResizable(tableId, storageKey) {
    const el = typeof tableId === 'string' ? document.getElementById(tableId) : tableId;
    if (!el) return;

    const table = el.tagName === 'TABLE' ? el : (el.closest('table') || el.parentElement?.closest('table'));
    if (!table) return;

    const thead = table.querySelector('thead');
    if (!thead) return;

    const ths = thead.querySelectorAll('th');
    if (!ths || ths.length === 0) return;

    let savedWidths = {};
    if (storageKey) {
        try {
            savedWidths = JSON.parse(localStorage.getItem(storageKey) || '{}');
        } catch (e) {}
    }

    table.style.tableLayout = 'fixed';

    ths.forEach((th, idx) => {
        th.style.position = 'relative';

        const colKey = th.dataset.colKey || `col_${idx}`;
        if (savedWidths[colKey]) {
            th.style.width = savedWidths[colKey] + 'px';
            th.style.minWidth = savedWidths[colKey] + 'px';
        }

        // Bloqueia qualquer clique no TH se o usuário estiver ou acabou de arrastar a coluna
        th.addEventListener('click', (e) => {
            if (window._isTableResizing || window._justFinishedResizing || e.target.classList.contains('th-resizer') || e.target.closest('.th-resizer')) {
                e.stopPropagation();
                e.stopImmediatePropagation();
                e.preventDefault();
                return false;
            }
        }, true);

        const oldResizer = th.querySelector('.th-resizer');
        if (oldResizer) oldResizer.remove();

        const resizer = document.createElement('div');
        resizer.className = 'th-resizer';
        th.appendChild(resizer);

        // Bloqueia clique direto no elemento resizer
        resizer.addEventListener('click', (e) => {
            e.stopPropagation();
            e.stopImmediatePropagation();
            e.preventDefault();
            return false;
        }, true);

        resizer.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            e.preventDefault();

            window._isTableResizing = true;
            window._justFinishedResizing = true;

            resizer.classList.add('resizing');
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';

            const startX = e.pageX;
            const startWidth = th.offsetWidth;

            // Permite encolher livremente durante o arraste
            th.style.minWidth = '25px';
            th.style.maxWidth = 'none';

            const onMouseMove = (moveEvent) => {
                moveEvent.preventDefault();
                const diffX = moveEvent.pageX - startX;
                const newWidth = Math.max(30, startWidth + diffX);
                th.style.width = newWidth + 'px';
                th.style.minWidth = newWidth + 'px';
            };

            const onMouseUp = (upEvent) => {
                if (upEvent) {
                    upEvent.preventDefault();
                    upEvent.stopPropagation();
                }
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp, true);
                resizer.classList.remove('resizing');
                document.body.style.cursor = '';
                document.body.style.userSelect = '';

                if (storageKey) {
                    try {
                        const currentSaved = JSON.parse(localStorage.getItem(storageKey) || '{}');
                        currentSaved[colKey] = th.offsetWidth;
                        localStorage.setItem(storageKey, JSON.stringify(currentSaved));
                    } catch (err) {}
                }

                window._isTableResizing = false;
                // Mantém a trava por 300ms para anular o evento 'click' gerado pelo browser no mouseup
                setTimeout(() => {
                    window._justFinishedResizing = false;
                }, 300);
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp, true);
        });
    });
}

function renderThead() {
    const tbody = document.getElementById('comprasTable');
    if (!tbody) return;
    const table = tbody.closest('table') || tbody.parentElement;
    if (!table) return;
    const thead = table.querySelector('thead');
    if (!thead) return;
    const activeCols = COL_DEFS.compras.filter(c => c.visible);

    let savedWidths = {};
    try {
        savedWidths = JSON.parse(localStorage.getItem('compras_col_widths') || '{}');
    } catch (e) {}

    const defaultWidths = {
        data: '80px',
        numeroNota: '88px',
        especie: '90px',
        fornecedor: '220px',
        placa: '95px',
        itens_count: '220px',
        valorTotal: '105px',
        pagamento: '140px',
        centro: '120px',
        actions: '75px'
    };
    
    thead.innerHTML = `<tr>${activeCols.map(c => {
        const isCurrent = currentSort.key === c.key;
        const canSort = c.key !== 'actions';
        
        let icon = '';
        if (canSort) {
            if (isCurrent) {
                icon = currentSort.dir === 'asc' 
                    ? '<i data-lucide="chevron-up" style="width:13px; color:var(--primary);"></i>' 
                    : '<i data-lucide="chevron-down" style="width:13px; color:var(--primary);"></i>';
            } else {
                icon = '<i data-lucide="chevrons-up-down" style="width:11px; opacity:0.25;"></i>';
            }
        }

        const alignRight = c.key === 'valorTotal' || c.key === 'actions';
        const alignCenter = c.key === 'data';
        const justify = alignRight ? 'flex-end' : (alignCenter ? 'center' : 'flex-start');
        
        const effectiveWidth = savedWidths[c.key] ? (savedWidths[c.key] + 'px') : (defaultWidths[c.key] || '100px');
        const widthStyle = `width: ${effectiveWidth}; min-width: ${effectiveWidth};`;
        const alignStyle = alignRight ? 'text-align: right;' : (alignCenter ? 'text-align: center;' : '');
        
        return `<th data-col-key="${c.key}" ${canSort ? `onclick="handleSort('${c.key}')"` : ''} style="cursor:${canSort ? 'pointer' : 'default'}; user-select:none; transition: all 0.2s; ${widthStyle} ${alignStyle}" class="${isCurrent ? 'active-sort' : ''}">
            <div style="display:flex; align-items:center; gap:0.35rem; justify-content: ${justify}; overflow: hidden; text-overflow: ellipsis;">
                <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${c.label}</span>
                ${icon ? `<span class="sort-icon-wrapper" style="display:flex; align-items:center; flex-shrink: 0;">${icon}</span>` : ''}
            </div>
        </th>`;
    }).join('')}</tr>`;
    if (window.lucide) lucide.createIcons();
    makeTableResizable(table, 'compras_col_widths');
}

window.handleSort = (key) => {
    if (window._isTableResizing || window._justFinishedResizing) return;
    if (currentSort.key === key) {
        currentSort.dir = currentSort.dir === 'asc' ? 'desc' : 'asc';
    } else {
        currentSort.key = key;
        currentSort.dir = 'asc';
    }
    renderCompras();
};

function renderCompras() {
    const list = document.getElementById('comprasTable');
    if (!list) return;
    renderThead();
    
    const norm = (str) => (str || '').toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const searchInput = document.getElementById('compraSearch');
    const search = norm(searchInput?.value);
    
    let filtered = compras.filter(c => {
        const fornecedorObj = (config.fornecedores || []).find(f => f.id == c.fornecedorId) || {};
        
        // Coletar placas vinculadas aos itens para busca
        const itemPlacas = (c.itens || c.items || []).map(it => {
            if (it.veiculoId) {
                const v = (vehicles || []).find(veh => veh.id == it.veiculoId);
                return v ? v.placa : '';
            }
            return '';
        }).join(' ');
        const itemPessoas = (c.itens || c.items || []).map(it => it.pessoa || '').join(' ');

        const searchable = [
            fornecedorObj.nome, 
            fornecedorObj.nome_fantasia, 
            c.numeroNota,
            c.manutencao_os_numero,
            (c.itens || c.items || []).map(i => `${i.produto || ''} ${i.observacao || ''}`).join(' '),
            itemPlacas,
            itemPessoas
        ].map(txt => norm(txt)).join(' ');

        return searchable.includes(search);
    });

    // --- APLICAR FILTROS RÁPIDOS ---
    const filterStart = document.getElementById('filterDateStart')?.value || '';
    const filterEnd = document.getElementById('filterDateEnd')?.value || '';
    const filterEsp = document.getElementById('filterEspecie')?.value || '';
    const filterForn = document.getElementById('filterFornecedor')?.value || '';
    const filterPlaca = document.getElementById('filterPlaca')?.value || '';
    const filterPai = document.getElementById('filterCentroPai')?.value || '';
    const filterCusto = document.getElementById('filterCusto')?.value || '';
    const filterPgto = document.getElementById('filterPagamento')?.value || '';
    const hasItemFilter = Boolean(filterPai || filterCusto || filterPlaca);

    filtered = filtered.filter(c => {
        const cDate = toStandardYYYYMMDD(c.data || c.data_emissao);
        if (filterStart && cDate < filterStart) return false;
        if (filterEnd && cDate > filterEnd) return false;
        if (filterEsp && c.especieId != filterEsp) return false;
        if (filterForn && c.fornecedorId != filterForn) return false;
        if (filterPgto && c.formaPgtoId != filterPgto) return false;
        
        if (filterPlaca) {
            const hasPlaca = (c.itens || []).some(it => String(it.veiculoId) === String(filterPlaca));
            if (!hasPlaca) return false;
        }

        if (filterCusto) {
            const hasCusto = (c.itens || []).some(it => String(it.centroCustoId) === String(filterCusto));
            if (!hasCusto) return false;
        }

        if (filterPai) {
            const hasPai = (c.itens || []).some(it => {
                const cc = (config.centrosCusto || []).find(x => String(x.id) === String(it.centroCustoId));
                return cc && (String(cc.parentId || cc.parent_id) === String(filterPai));
            });
            if (!hasPai) return false;
        }
        
        return true;
    });

    // --- APLICAR ORDENAÇÃO ---
    filtered.sort((a, b) => {
        let valA, valB;

        switch (currentSort.key) {
            case 'data':
                valA = parseDateRobust(a.data);
                valB = parseDateRobust(b.data);
                break;
            case 'valorTotal':
                valA = parseFloat(a.valorTotal) || 0;
                valB = parseFloat(b.valorTotal) || 0;
                break;
            case 'numeroNota':
                valA = (a.numeroNota || '').toString();
                valB = (b.numeroNota || '').toString();
                return currentSort.dir === 'asc' ? valA.localeCompare(valB, undefined, {numeric: true}) : valB.localeCompare(valA, undefined, {numeric: true});
            case 'fornecedor':
                valA = ((config.fornecedores || []).find(f => f.id == a.fornecedorId)?.nome || '').toLowerCase();
                valB = ((config.fornecedores || []).find(f => f.id == b.fornecedorId)?.nome || '').toLowerCase();
                break;
            case 'especie':
                valA = ((config.especiesNota || []).find(e => e.id == a.especieId)?.nome || '').toLowerCase();
                valB = ((config.especiesNota || []).find(e => e.id == b.especieId)?.nome || '').toLowerCase();
                break;
            case 'pagamento':
                valA = ((config.tiposPgto || []).find(p => p.id == a.formaPgtoId)?.nome || '').toLowerCase();
                valB = ((config.tiposPgto || []).find(p => p.id == b.formaPgtoId)?.nome || '').toLowerCase();
                break;
            case 'itens_count':
                valA = (a.itens || []).length;
                valB = (b.itens || []).length;
                break;
            default:
                valA = (a[currentSort.key] || '').toString().toLowerCase();
                valB = (b[currentSort.key] || '').toString().toLowerCase();
        }

        if (valA < valB) return currentSort.dir === 'asc' ? -1 : 1;
        if (valA > valB) return currentSort.dir === 'asc' ? 1 : -1;
        return 0;
    });

    // Sync KPIs with filtered data
    updateDashboard(filtered);
    updateSelectionKPIs(filtered);

    // --- LOGICA DE PAGINAÇÃO ---
    const totalRecords = filtered.length;
    const totalPages = Math.ceil(totalRecords / pageSize) || 1;
    if (currentPage > totalPages) currentPage = totalPages;
    
    const startIdx = (currentPage - 1) * pageSize;
    const endIdx = startIdx + pageSize;
    const pageRecords = filtered.slice(startIdx, endIdx);
    
    updatePaginationUI(totalRecords, startIdx, endIdx);

    list.innerHTML = pageRecords.map(c => {
        const activeCols = COL_DEFS.compras.filter(col => col.visible);
        
        // Helper to generate a consistent color based on string
        const getColor = (str) => {
            if (!str) return '#64748b';
            let hash = 0;
            for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
            return `hsl(${Math.abs(hash) % 360}, 60%, 65%)`;
        };

        const cells = activeCols.map(col => {
            if (col.key === 'data') return `<td data-label="Data" style="text-align:center; white-space:nowrap;"><span style="font-size:0.75rem; font-weight:700;">${formatDateBR(c.data)}</span></td>`;
            if (col.key === 'numeroNota') {
                let badge = '';
                if (c.consolidadoVales || c.consolidado_vales) {
                    badge = `<span style="background: rgba(16,185,129,0.15); color:#10b981; padding: 0.1rem 0.35rem; border-radius: 4px; font-size: 0.58rem; font-weight:800; border: 1px solid rgba(16,185,129,0.3); margin-left: 4px;">FECHAMENTO</span>`;
                } else if (c.parentFaturamentoId || c.parent_faturamento_id) {
                    const parentId = c.parentFaturamentoId || c.parent_faturamento_id;
                    let parentText = '';
                    if (parentId === 'MANUAL' || (parentId && parentId.toString().startsWith('MANUAL-'))) {
                        parentText = ' (MANUAL)';
                    } else {
                        const parentNf = compras.find(p => p.id == parentId);
                        if (parentNf) {
                            parentText = ` (NF #${parentNf.numeroNota})`;
                        }
                    }
                    badge = `<span style="background: rgba(245,158,11,0.15); color:#f59e0b; padding: 0.1rem 0.35rem; border-radius: 4px; font-size: 0.58rem; font-weight:800; border: 1px solid rgba(245,158,11,0.3); margin-left: 4px;">FATURADO${parentText}</span>`;
                }
                const osBadge = c.manutencao_os_numero
                    ? `<span style="background: rgba(99,102,241,0.14); color:#6366f1; padding: 0.1rem 0.38rem; border-radius: 4px; font-size: 0.58rem; font-weight:800; border: 1px solid rgba(99,102,241,0.3); margin-left: 4px;">${c.manutencao_os_numero}</span>`
                    : '';

                return `<td data-label="Nota" style="white-space:nowrap;"><span style="font-family:'JetBrains Mono'; font-weight:800; font-size:0.75rem; color:var(--primary); cursor:pointer; text-decoration:underline; text-underline-offset:3px;" onclick="openViewModal('${c.id}')">#${c.numeroNota}</span>${badge}${osBadge}</td>`;
            }
            
            if (col.key === 'especie') {
                const esp = (config.especiesNota || []).find(e => e.id == c.especieId);
                const nome = esp ? esp.nome : '-';
                const cor = getColor(nome);
                return `<td data-label="Espécie" style="white-space:nowrap;"><span style="background:${cor}22; color:${cor}; padding:0.15rem 0.45rem; border-radius:4px; font-size:0.62rem; font-weight:800; border:1px solid ${cor}44;">${nome}</span></td>`;
            }

            if (col.key === 'fornecedor') {
                const fornNome = config.fornecedores.find(f => f.id == c.fornecedorId)?.nome || '-';
                return `<td data-label="Fornecedor" style="font-weight:700; font-size:0.74rem; line-height:1.25;" title="${fornNome}">${fornNome}</td>`;
            }
            
            if (col.key === 'placa') {
                const itns = c.itens || c.items || [];
                const uniquePlacas = [...new Set(itns.map(it => {
                    if (it.pessoa) {
                        return it.pessoa;
                    }
                    if (it.veiculoId) {
                        const v = (vehicles || []).find(veh => veh.id == it.veiculoId);
                        return v ? v.placa : null;
                    }
                    return null;
                }).filter(p => p !== null))];
                
                if (uniquePlacas.length === 0) return `<td data-label="Placa"><span style="color:var(--text-muted); font-size:0.7rem;">-</span></td>`;
                
                return `<td data-label="Placa">
                    <div style="display:flex; flex-wrap:wrap; gap:3px;">
                        ${uniquePlacas.map(p => `<span class="placa-badge" style="font-size:0.68rem; padding:1px 5px; border-radius:4px;">${p}</span>`).join('')}
                    </div>
                </td>`;
            }

            if (col.key === 'itens_count') {
                const itns = c.itens || c.items || [];
                const summary = itns.map(it => {
                    const isS = it.tipo === 'servico';
                    const label = isS ? 'S' : 'P';
                    const col = isS ? '#f59e0b' : '#10b981';
                    const obsHtml = it.observacao
                        ? `<div style="font-size:0.64rem; color:#92400e; font-style:italic; padding-left:15px; max-width:260px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeCompraOsHtml(it.observacao)}">↳ ${escapeCompraOsHtml(it.observacao)}</div>`
                        : '';
                    return `<div style="margin-bottom:2px;">
                        <div style="font-size:0.68rem; color:var(--text-muted); display:flex; align-items:center; gap:3px; line-height:1.2;">
                            <span style="color:${col}; font-weight:900; font-size:0.58rem; border:1px solid ${col}44; width:12px; height:12px; display:flex; align-items:center; justify-content:center; border-radius:3px;">${label}</span>
                            <span>${it.quantidade}x ${it.produto}</span>
                        </div>
                        ${obsHtml}
                    </div>`;
                }).join('');
                return `<td data-label="Itens">
                    <div style="font-weight:800; font-size:0.72rem; color:var(--primary); margin-bottom:2px;">${itns.length} ite${itns.length > 1 ? 'ns' : 'm'}</div>
                    ${summary}
                </td>`;
            }

            if (col.key === 'valorTotal') {
                const totalNota = parseFloat(c.valorTotal) || 0;
                let subBadge = '';
                if (hasItemFilter) {
                    let totalFiltrado = 0;
                    (c.itens || c.items || []).forEach(it => {
                        let match = true;
                        if (filterCusto && String(it.centroCustoId) !== String(filterCusto)) match = false;
                        if (filterPai) {
                            const cc = (config.centrosCusto || []).find(x => String(x.id) === String(it.centroCustoId));
                            if (!cc || (String(cc.parentId || cc.parent_id) !== String(filterPai))) match = false;
                        }
                        if (filterPlaca && String(it.veiculoId) !== String(filterPlaca)) match = false;
                        if (match) {
                            totalFiltrado += (parseFloat(it.quantidade) || 1) * (parseFloat(it.valorUnitario) || 0);
                        }
                    });
                    if (Math.abs(totalFiltrado - totalNota) > 0.01) {
                        subBadge = `<div style="font-size:0.68rem; color:#10b981; font-weight:700; margin-top:2px; white-space:nowrap; display:flex; align-items:center; gap:2px;" title="Valor correspondente apenas aos itens que atendem aos filtros ativos"><span>↳ Filtrado:</span> <span>R$ ${totalFiltrado.toLocaleString('pt-BR', {minimumFractionDigits: 2})}</span></div>`;
                    }
                }
                return `<td data-label="Valor Total" style="text-align:right; white-space:nowrap;">
                    <div style="font-weight:800; color:#818cf8; font-size:0.80rem;">R$ ${totalNota.toLocaleString('pt-BR', {minimumFractionDigits: 2})}</div>
                    ${subBadge}
                </td>`;
            }
            
            if (col.key === 'pagamento') {
                const pgto = config.tiposPgto.find(p => p.id == c.formaPgtoId);
                const nome = pgto ? pgto.nome : '-';
                const cor = getColor(nome);
                const venc = c.vencimento ? new Date(c.vencimento + 'T12:00:00').toLocaleDateString('pt-BR') : '-';
                const parcInfo = c.parcelasData && c.parcelasData.length > 0 ? `<div style="font-size:0.58rem; color:#10b981; font-weight:800; margin-top:2px;"><i data-lucide="layers" style="width:9px; height:9px; vertical-align:middle;"></i> ${c.parcelasData.length}x PARCELADO</div>` : '';
                
                let integPgtoTag = '';
                const isIntegrado = c.integradoFinanceiro || c.integrado_financeiro;
                const dtInteg = c.dataIntegracao || c.data_integracao;
                const isBaixadoDireto = c.baixado_sem_integrar || c.baixadoSemIntegrar;
                const isRetornoFinanceiro = c.retorno_integracao || (c.observacoes && c.observacoes.includes('[RETORNO FINANCEIRO:'));
                const motivoRetorno = c.motivo_retorno_integracao || 'Excluído no Financeiro';

                if (isIntegrado) {
                    const dtFormat = dtInteg ? new Date(dtInteg).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
                    if (isBaixadoDireto) {
                        integPgtoTag = `<div style="font-size:0.58rem; color:#3b82f6; font-weight:800; margin-top:2px; display:flex; align-items:center; gap:2px;"><i data-lucide="check-square" style="width:9px; height:9px;"></i> Baixado ${dtFormat ? `(${dtFormat})` : ''}</div>`;
                    } else {
                        integPgtoTag = `<div style="font-size:0.58rem; color:#10b981; font-weight:800; margin-top:2px; display:flex; align-items:center; gap:2px;"><i data-lucide="check-circle-2" style="width:9px; height:9px;"></i> Integrado ${dtFormat ? `(${dtFormat})` : ''}</div>`;
                    }
                } else if (isRetornoFinanceiro) {
                    integPgtoTag = `<div style="font-size:0.58rem; color:#ef4444; font-weight:800; margin-top:2px; display:flex; align-items:center; gap:2px;" title="${motivoRetorno}"><i data-lucide="alert-circle" style="width:9px; height:9px;"></i> Retornou da Integração</div>`;
                }

                return `<td data-label="Pagamento">
                    <span style="background:${cor}22; color:${cor}; padding:0.15rem 0.45rem; border-radius:4px; font-size:0.62rem; font-weight:800; border:1px solid ${cor}44;">${nome}</span>
                    <div style="font-size:0.68rem; color:var(--text-muted); margin-top:2px; font-weight:600;">Venc: ${venc}</div>
                    ${parcInfo}
                    ${integPgtoTag}
                </td>`;
            }

            if (col.key === 'actions') {
                const isIntegrada = c.integradoFinanceiro === true || c.integrado_financeiro === true;
                return `<td data-label="Ações" style="text-align:right; white-space:nowrap;">
                    <div style="display:flex; gap:0.35rem; justify-content:flex-end;">
                        <button class="action-btn-mini" onclick="showCompraHistory('${c.id}')" title="Histórico da Nota" style="background:rgba(16, 185, 129, 0.12); border:1px solid rgba(16, 185, 129, 0.25); color:#10b981; border-radius:6px; cursor:pointer; width:24px; height:24px; display:flex; align-items:center; justify-content:center;"><i data-lucide="history" style="width:12px; height:12px;"></i></button>
                        ${isIntegrada ? `
                            <button class="action-btn-mini" onclick="alert('⚠️ Esta nota fiscal já está integrada ao setor Financeiro e não pode ser alterada.\n\nPara modificá-la, o lançamento correspondente deve ser excluído no módulo Financeiro para que ela retorne.');" title="Nota integrada ao Financeiro (Bloqueada para alteração)" style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); color:#64748b; border-radius:6px; cursor:not-allowed; width:24px; height:24px; display:flex; align-items:center; justify-content:center;"><i data-lucide="lock" style="width:12px; height:12px;"></i></button>
                            <button class="action-btn-mini" onclick="alert('⚠️ Esta nota fiscal já está integrada ao setor Financeiro e não pode ser excluída.\n\nPara excluí-la, o lançamento correspondente deve ser excluído no módulo Financeiro para que ela retorne.');" title="Nota integrada ao Financeiro (Bloqueada para exclusão)" style="background:rgba(239,68,68,0.03); border:1px solid rgba(239,68,68,0.08); color:#64748b; border-radius:6px; cursor:not-allowed; width:24px; height:24px; display:flex; align-items:center; justify-content:center;"><i data-lucide="lock" style="width:12px; height:12px;"></i></button>
                        ` : `
                            <button class="action-btn-mini" onclick="openCompraModal('${c.id}')" title="Editar" data-perm="compras_historico:edit" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:#fff; border-radius:6px; cursor:pointer; width:24px; height:24px; display:flex; align-items:center; justify-content:center;"><i data-lucide="edit-2" style="width:12px; height:12px;"></i></button>
                            <button class="action-btn-mini" onclick="deleteCompra('${c.id}')" title="Excluir" data-perm="compras_historico:delete" style="background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.2); color:#ef4444; border-radius:6px; cursor:pointer; width:24px; height:24px; display:flex; align-items:center; justify-content:center;"><i data-lucide="trash-2" style="width:12px; height:12px;"></i></button>
                        `}
                    </div>
                </td>`;
            }
            return `<td data-label="-">-</td>`;
        }).join('');
        return `<tr>${cells}</tr>`;
    }).join('');
    if (window.lucide) lucide.createIcons();
}

function updateDropdowns() {
    const fn = (id, list, formatFn, placeholder = 'Selecione...') => { 
        const el = document.getElementById(id);
        if(el) {
            const prevVal = el.value;
            el.innerHTML = `<option value="">${placeholder}</option>` + list.map(x => {
                const text = formatFn ? formatFn(x) : x.nome;
                return `<option value="${x.id}">${text}</option>`;
            }).join('');
            if (prevVal && Array.from(el.options).some(o => String(o.value) === String(prevVal))) {
                el.value = prevVal;
            }
        }
    };
    fn('centroCustoId', config.centrosCusto.filter(c => c.parentId), c => (c.cod ? `${c.cod} - ` : '') + '↳ ' + c.nome);
    fn('tipoPgtoId', config.tiposPgto);
    fn('especieId', config.especiesNota || []);

    // Initial populate of Quick Filters
    updateFilterOptionsDynamically();
    
    if (document.getElementById('dash_date_start')) {
        updateDashFilterOptionsDynamically();

        // Set default dashboard period (Current Month)
        const btnMonth = Array.from(document.querySelectorAll('.preset-btn')).find(b => b.innerText.includes('Mês Atual'));
        if (btnMonth) {
            setDashPeriod('month', btnMonth);
        } else {
            applyDashboardFilters();
        }
    }

    // New: Update all item cost centers in rows to reflect new data
    document.querySelectorAll('.item-cc').forEach(sel => {
        const currentVal = sel.value;
        const list = config.centrosCusto.filter(cc => !!cc.parentId).sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
        sel.innerHTML = '<option value="">Centro de Custo...</option>' + 
            list.map(cc => `<option value="${cc.id}" ${currentVal == cc.id ? 'selected' : ''}>${cc.nome}</option>`).join('');
    });
}

function isFechamentoConsolidadoVales(c) {
    if (!c) return false;
    return Boolean(
        c.consolidadoVales || 
        c.consolidado_vales || 
        (c.id && String(c.id).startsWith('NC-FAT-')) ||
        (c.observacoes && String(c.observacoes).includes('[CONSOLIDADO FECHAMENTO VALES]'))
    );
}

function updateDashboard(records = null) {
    const dataToUse = (records || compras).filter(c => !isFechamentoConsolidadoVales(c));
    const total = dataToUse.reduce((acc, curr) => acc + (parseFloat(curr.valorTotal) || 0), 0);
    const count = dataToUse.length;
    const avg = count > 0 ? total / count : 0;
    
    const now = new Date();
    const todayStr = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    
    const vencimentosHoje = dataToUse.filter(c => {
        if (c.vencimento === todayStr) return true;
        if (c.parcelasData && c.parcelasData.length > 0) {
            return c.parcelasData.some(p => p.data === todayStr);
        }
        return false;
    }).length;

    if (document.getElementById('dash_total_compras')) 
        document.getElementById('dash_total_compras').innerText = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    
    if (document.getElementById('dash_count_compras')) 
        document.getElementById('dash_count_compras').innerText = count;
        
    if (document.getElementById('dash_avg_compra')) 
        document.getElementById('dash_avg_compra').innerText = avg.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        
    if (document.getElementById('dash_vencimentos_hoje')) {
        document.getElementById('dash_vencimentos_hoje').innerText = vencimentosHoje;
        const card = document.getElementById('card_vencimentos');
        if (card) {
            if (vencimentosHoje > 0) {
                card.style.borderLeft = '4px solid #ef4444';
                document.getElementById('dash_vencimentos_hoje').style.color = '#ef4444';
            } else {
                card.style.borderLeft = '1px solid var(--border-color)';
                document.getElementById('dash_vencimentos_hoje').style.color = 'white';
            }
        }
    }

    if (currentTab === 'dashboard') {
        renderCharts(dataToUse);
    }
    
    if (window.lucide) lucide.createIcons();
}

function updateSelectionKPIs(records) {
    const filteredRecords = records.filter(c => !isFechamentoConsolidadoVales(c));
    const count = filteredRecords.length;

    // Verificar se há filtros específicos de item ativos (Centro de Custo Pai, Subcentro ou Placa)
    const filterPai = document.getElementById('filterCentroPai')?.value || '';
    const filterCusto = document.getElementById('filterCusto')?.value || '';
    const filterPlaca = document.getElementById('filterPlaca')?.value || '';
    const hasItemFilter = Boolean(filterPai || filterCusto || filterPlaca);

    // Helper para verificar se um item individual bate com os filtros específicos ativos
    const isItemMatchingFilters = (it) => {
        if (filterCusto && String(it.centroCustoId) !== String(filterCusto)) {
            return false;
        }
        if (filterPai) {
            const cc = (config.centrosCusto || []).find(x => String(x.id) === String(it.centroCustoId));
            if (!cc || String(cc.parentId || cc.parent_id) !== String(filterPai)) {
                return false;
            }
        }
        if (filterPlaca && String(it.veiculoId) !== String(filterPlaca)) {
            return false;
        }
        return true;
    };

    // Calcular o total selecionado:
    // Se houver filtro de centro de custo / placa ativo, somar estritamente os itens que atendem ao filtro!
    let total = 0;
    if (hasItemFilter) {
        filteredRecords.forEach(c => {
            (c.itens || []).forEach(it => {
                if (isItemMatchingFilters(it)) {
                    total += (parseFloat(it.quantidade) || 1) * (parseFloat(it.valorUnitario) || 0);
                }
            });
        });
    } else {
        total = filteredRecords.reduce((acc, curr) => acc + (parseFloat(curr.valorTotal) || 0), 0);
    }

    const totalEl = document.getElementById('sel_total_valor');
    const countEl = document.getElementById('sel_total_notas');
    const breakdownEl = document.getElementById('sel_cc_breakdown');

    if (totalEl) totalEl.innerText = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    if (countEl) countEl.innerText = count;

    if (breakdownEl) {
        if (count === 0) {
            breakdownEl.innerHTML = '<div style="color: var(--text-muted); font-size: 0.7rem; text-align: center;">Nenhum dado para analisar</div>';
            return;
        }

        // Calculate breakdown by Parent Cost Center (somente dos itens que atendem ao filtro)
        const ccMap = {};
        let grandTotalItems = 0;

        filteredRecords.forEach(c => {
            (c.itens || []).forEach(it => {
                if (hasItemFilter && !isItemMatchingFilters(it)) {
                    return; // Ignora itens de outros centros de custo que não batem com o filtro ativo!
                }

                if (it.centroCustoId) {
                    const cc = (config.centrosCusto || []).find(x => String(x.id) === String(it.centroCustoId));
                    let parentName = 'Outros / Não Identificado';
                    if (cc) {
                        let parent = cc;
                        const pId = cc.parentId || cc.parent_id;
                        if (pId) {
                            const foundParent = (config.centrosCusto || []).find(x => String(x.id) === String(pId));
                            if (foundParent) parent = foundParent;
                        }
                        const pNome = parent.nome || parent.descricao || parent.nome_centro;
                        parentName = (parent.cod ? `${parent.cod} - ` : '') + (pNome || 'Centro de Custo');
                    }
                    const val = (parseFloat(it.quantidade) || 0) * (parseFloat(it.valorUnitario) || 0);
                    if (val > 0) {
                        ccMap[parentName] = (ccMap[parentName] || 0) + val;
                        grandTotalItems += val;
                    }
                }
            });
        });

        const sortedCCs = Object.keys(ccMap).sort((a, b) => ccMap[b] - ccMap[a]);
        
        // Store globally for the detail modal
        currentCCBreakdown = { sortedCCs, ccMap, grandTotalItems };

        if (sortedCCs.length === 0 || grandTotalItems === 0) {
            breakdownEl.innerHTML = '<div style="color: var(--text-muted); font-size: 0.7rem; text-align: center;">Sem informações de centro de custo</div>';
            if (breakdownEl.parentElement) breakdownEl.parentElement.title = "";
            return;
        }

        const colors = ['#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e'];

        const tooltipText = sortedCCs.map(name => {
            const val = ccMap[name];
            const pct = (val / grandTotalItems) * 100;
            return `${name}: ${pct.toFixed(1)}% (R$ ${val.toLocaleString('pt-BR', {minimumFractionDigits: 2})})`;
        }).join('\n');
        if (breakdownEl.parentElement) breakdownEl.parentElement.title = tooltipText;

        breakdownEl.innerHTML = sortedCCs.slice(0, 3).map((name, i) => {
            const val = ccMap[name];
            const pct = (val / grandTotalItems) * 100;
            const color = colors[i % colors.length];
            
            return `
                <div style="display: flex; flex-direction: column; gap: 4px;">
                    <div style="display: flex; justify-content: space-between; font-size: 0.65rem; font-weight: 700; color: var(--text-main);">
                        <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 70%;">${name}</span>
                        <span>${pct.toFixed(1)}%</span>
                    </div>
                    <div style="height: 4px; background: rgba(255,255,255,0.05); border-radius: 2px; overflow: hidden;">
                        <div style="height: 100%; width: ${pct}%; background: ${color}; box-shadow: 0 0 8px ${color}44;"></div>
                    </div>
                </div>
            `;
        }).join('');
        
        if (sortedCCs.length > 3) {
             breakdownEl.innerHTML += `<div style="font-size: 0.6rem; color: var(--text-muted); text-align: right; margin-top: 2px;">+ ${sortedCCs.length - 3} outros centros</div>`;
        }
    }
}

let ccDetailViewMode = 'list'; // 'list' | 'chart'
let ccDetailChartInstance = null;

window.toggleCCDetailView = () => {
    ccDetailViewMode = ccDetailViewMode === 'list' ? 'chart' : 'list';
    updateCCDetailView();
};

function updateCCDetailView() {
    const listEl = document.getElementById('ccDetailList');
    const chartContainer = document.getElementById('ccDetailChartContainer');
    const toggleBtn = document.getElementById('btnToggleCCView');

    if (!listEl || !chartContainer || !toggleBtn) return;

    if (ccDetailViewMode === 'chart') {
        listEl.style.display = 'none';
        chartContainer.style.display = 'block';
        toggleBtn.innerHTML = `<i data-lucide="list" style="width:16px; height:16px;"></i> Visão em Lista`;
        renderCCDetailPieChart();
    } else {
        listEl.style.display = 'flex';
        chartContainer.style.display = 'none';
        toggleBtn.innerHTML = `<i data-lucide="pie-chart" style="width:16px; height:16px;"></i> Gráfico em Disco`;
    }
    if (window.lucide) lucide.createIcons();
}

function renderCCDetailPieChart() {
    if (!window.Chart || !currentCCBreakdown || !currentCCBreakdown.sortedCCs) return;
    const canvas = document.getElementById('ccDetailPieChart');
    if (!canvas) return;

    if (ccDetailChartInstance) {
        ccDetailChartInstance.destroy();
        ccDetailChartInstance = null;
    }

    const labels = currentCCBreakdown.sortedCCs;
    const dataValues = labels.map(name => currentCCBreakdown.ccMap[name]);
    const total = currentCCBreakdown.grandTotalItems || 1;
    const colors = ['#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#10b981', '#f59e0b', '#3b82f6'];

    const isDark = document.body.classList.contains('dark-theme') || !document.body.getAttribute('data-theme')?.includes('pastel');
    const textColor = isDark ? '#f8fafc' : '#1e293b';

    ccDetailChartInstance = new Chart(canvas, {
        type: 'doughnut',
        data: {
            labels: labels,
            datasets: [{
                data: dataValues,
                backgroundColor: colors.slice(0, labels.length),
                borderColor: isDark ? '#0f172a' : '#ffffff',
                borderWidth: 2,
                hoverOffset: 10
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        color: textColor,
                        padding: 14,
                        font: { size: 12, weight: '700' },
                        generateLabels: (chart) => {
                            const data = chart.data;
                            if (data.labels.length && data.datasets.length) {
                                return data.labels.map((label, i) => {
                                    const val = data.datasets[0].data[i];
                                    const pct = ((val / total) * 100).toFixed(1);
                                    return {
                                        text: `${label} (${pct}%)`,
                                        fillStyle: colors[i % colors.length],
                                        strokeStyle: colors[i % colors.length],
                                        lineWidth: 0,
                                        hidden: isNaN(data.datasets[0].data[i]) || chart.getDatasetMeta(0).data[i].hidden,
                                        index: i
                                    };
                                });
                            }
                            return [];
                        }
                    }
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            const val = context.raw || 0;
                            const pct = ((val / total) * 100).toFixed(1);
                            return ` R$ ${val.toLocaleString('pt-BR', {minimumFractionDigits: 2})} (${pct}%)`;
                        }
                    }
                }
            },
            cutout: '60%'
        }
    });
}

window.openCCDetailModal = () => {
    const listEl = document.getElementById('ccDetailList');
    const totalEl = document.getElementById('ccDetailGrandTotal');
    const modal = document.getElementById('ccDetailModal');

    if (!listEl || !totalEl || !modal) return;

    totalEl.innerText = currentCCBreakdown.grandTotalItems.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    const colors = ['#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e'];

    listEl.innerHTML = currentCCBreakdown.sortedCCs.map((name, i) => {
        const val = currentCCBreakdown.ccMap[name];
        const pct = (val / currentCCBreakdown.grandTotalItems) * 100;
        const color = colors[i % colors.length];

        return `
            <div style="background: rgba(0,0,0,0.03); border: 1px solid var(--border-color, rgba(0,0,0,0.08)); padding: 1rem; border-radius: 12px; display: flex; flex-direction: column; gap: 0.8rem;">
                <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                    <div style="display: flex; flex-direction: column;">
                        <span style="font-size: 0.95rem; font-weight: 800; color: var(--text-main);">${name || 'Centro de Custo'}</span>
                        <span style="font-size: 0.7rem; color: var(--text-muted); font-weight: 600; text-transform: uppercase; margin-top: 0.2rem;">Centro de Custo Pai</span>
                    </div>
                    <div style="text-align: right;">
                        <div style="font-size: 1.1rem; font-weight: 900; color: var(--text-main);">R$ ${val.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div>
                        <div style="font-size: 0.75rem; font-weight: 800; color: ${color};">${pct.toFixed(1)}% do total</div>
                    </div>
                </div>
                <div style="height: 6px; background: rgba(0,0,0,0.1); border-radius: 3px; overflow: hidden;">
                    <div style="height: 100%; width: ${pct}%; background: ${color}; box-shadow: 0 0 10px ${color}66;"></div>
                </div>
            </div>
        `;
    }).join('');

    updateCCDetailView();
    modal.classList.add('active');
};

window.closeCCDetailModal = () => {
    if (ccDetailChartInstance) {
        ccDetailChartInstance.destroy();
        ccDetailChartInstance = null;
    }
    document.getElementById('ccDetailModal').classList.remove('active');
};

function renderCharts(data) {
    if (!window.Chart) return;

    // 1. Evolução (Últimos 6 meses)
    const months = [];
    const monthlyValues = [];
    for (let i = 5; i >= 0; i--) {
        const d = new Date();
        d.setMonth(d.getMonth() - i);
        const monthYear = d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' });
        months.push(monthYear);
        
        const mStart = new Date(d.getFullYear(), d.getMonth(), 1);
        const mEnd = new Date(d.getFullYear(), d.getMonth() + 1, 0);
        
        const mTotal = data.filter(c => {
            const cDate = new Date(c.data + 'T12:00:00');
            return cDate >= mStart && cDate <= mEnd;
        }).reduce((acc, curr) => acc + (parseFloat(curr.valorTotal) || 0), 0);
        
        monthlyValues.push(mTotal);
    }

    renderChart('chartEvolucao', 'evolucao', {
        type: 'line',
        data: {
            labels: months,
            datasets: [{
                label: 'Total Gasto (R$)',
                data: monthlyValues,
                borderColor: '#818cf8',
                backgroundColor: 'rgba(129, 140, 248, 0.2)',
                fill: true,
                tension: 0.4,
                borderWidth: 3,
                pointBackgroundColor: '#818cf8',
                pointRadius: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: { beginAtZero: true, grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8', font: { size: 10 } } },
                x: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 10 } } }
            }
        }
    });

    // 2. Mix (Peças vs Serviços)
    let totalPecas = 0;
    let totalServicos = 0;
    data.forEach(c => {
        (c.itens || []).forEach(it => {
            const val = (parseFloat(it.quantidade) || 0) * (parseFloat(it.valorUnitario) || 0);
            if (it.tipo === 'servico') totalServicos += val;
            else totalPecas += val;
        });
    });

    renderChart('chartMix', 'mix', {
        type: 'doughnut',
        data: {
            labels: ['Peças', 'Serviços'],
            datasets: [{
                data: [totalPecas, totalServicos],
                backgroundColor: ['#10b981', '#f59e0b'],
                borderWidth: 0,
                hoverOffset: 10
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { color: '#94a3b8', padding: 20, font: { size: 11, weight: '600' } } }
            },
            cutout: '70%'
        }
    });

    // 3. Centro de Custo
    const ccMap = {};
    data.forEach(c => {
        (c.itens || []).forEach(it => {
            if (it.centroCustoId) {
                const cc = config.centrosCusto.find(x => x.id == it.centroCustoId);
                const name = cc ? cc.nome : 'Outros';
                ccMap[name] = (ccMap[name] || 0) + ((parseFloat(it.quantidade) || 0) * (parseFloat(it.valorUnitario) || 0));
            }
        });
    });
    const ccLabels = Object.keys(ccMap).sort((a,b) => ccMap[b] - ccMap[a]).slice(0, 5);
    const ccData = ccLabels.map(l => ccMap[l]);

    renderChart('chartCentroCusto', 'centroCusto', {
        type: 'polarArea',
        data: {
            labels: ccLabels,
            datasets: [{
                data: ccData,
                backgroundColor: ['#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899'],
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { color: '#94a3b8', boxWidth: 10, font: { size: 9 } } }
            },
            scales: { r: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { display: false } } }
        }
    });

    // 4. Top Fornecedores
    const fornMap = {};
    data.forEach(c => {
        const forn = config.fornecedores.find(f => f.id == c.fornecedorId);
        const name = forn ? forn.nome : 'Não Identificado';
        fornMap[name] = (fornMap[name] || 0) + (parseFloat(c.valorTotal) || 0);
    });
    const fornLabels = Object.keys(fornMap).sort((a,b) => fornMap[b] - fornMap[a]).slice(0, 10);
    const fornData = fornLabels.map(l => fornMap[l]);

    renderChart('chartTopFornecedores', 'topFornecedores', {
        type: 'bar',
        data: {
            labels: fornLabels,
            datasets: [{
                label: 'Total Gasto (R$)',
                data: fornData,
                backgroundColor: 'rgba(92, 96, 245, 0.7)',
                borderRadius: 8,
                hoverBackgroundColor: '#5c60f5'
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8', font: { size: 10 } } },
                y: { grid: { display: false }, ticks: { color: '#fff', font: { size: 10, weight: '700' } } }
            }
        }
    });

    // 5. Custo por Veículo
    const vehMap = {};
    data.forEach(c => {
        (c.itens || []).forEach(it => {
            if (it.veiculoId) {
                const v = vehicles.find(x => x.id == it.veiculoId);
                const plate = v ? v.placa : 'Desconhecido';
                vehMap[plate] = (vehMap[plate] || 0) + ((parseFloat(it.quantidade) || 0) * (parseFloat(it.valorUnitario) || 0));
            }
        });
    });
    const vehLabels = Object.keys(vehMap).sort((a,b) => vehMap[b] - vehMap[a]).slice(0, 10);
    const vehData = vehLabels.map(l => vehMap[l]);

    renderChart('chartVeiculos', 'veiculos', {
        type: 'bar',
        data: {
            labels: vehLabels,
            datasets: [{
                label: 'Gasto por Veículo (R$)',
                data: vehData,
                backgroundColor: 'rgba(168, 85, 247, 0.7)',
                borderRadius: 8,
                hoverBackgroundColor: '#a855f7'
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8', font: { size: 10 } } },
                y: { grid: { display: false }, ticks: { color: '#fff', font: { size: 10, weight: '700' } } }
            }
        }
    });

    // 6. Top Peças
    const prodMap = {};
    data.forEach(c => {
        (c.itens || []).forEach(it => {
            if (it.tipo !== 'servico') {
                const name = it.produto || 'Item não identificado';
                prodMap[name] = (prodMap[name] || 0) + ((parseFloat(it.quantidade) || 0) * (parseFloat(it.valorUnitario) || 0));
            }
        });
    });
    const prodLabels = Object.keys(prodMap).sort((a,b) => prodMap[b] - prodMap[a]).slice(0, 5);
    const prodData = prodLabels.map(l => prodMap[l]);

    renderChart('chartPecas', 'pecas', {
        type: 'pie',
        data: {
            labels: prodLabels,
            datasets: [{
                data: prodData,
                backgroundColor: ['#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef'],
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { color: '#94a3b8', boxWidth: 10, font: { size: 9 } } }
            }
        }
    });
}

function renderChart(canvasId, chartKey, config) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    
    if (charts[chartKey]) {
        charts[chartKey].destroy();
    }
    
    charts[chartKey] = new Chart(canvas, config);
}

window.quickAdd = (type, triggerBtn = null) => {
    window._compraReturnFocusEl = triggerBtn || document.activeElement;
    if (type === 'fornecedores' || type === 'fornecedor') { openFornecedorModal(); return; }
    if (type === 'custo') {
        window._pendingCustoRow = triggerBtn ? triggerBtn.closest('.item-row') : null;
        openCustoModal();
        return;
    }
    
    const normalizedTab = type === 'pgto' ? 'pagamento' : (type === 'servico' ? 'servicos' : type);
    window._pendingServicoRow = (normalizedTab === 'servicos' && triggerBtn) ? triggerBtn.closest('.item-row') : null;

    // Para outros (pagamento, especie, servicos), usamos o modal genérico
    const modal = document.getElementById('genericModal');
    document.getElementById('genericEditId').value = '';
    document.getElementById('genericEditTab').value = normalizedTab;

    const nomeInput = document.getElementById('genericInputNome');
    if (nomeInput) {
        if (normalizedTab === 'servicos' && window._pendingServicoRow) {
            const currentDesc = window._pendingServicoRow.querySelector('.item-servico-desc')?.value?.trim() || '';
            nomeInput.value = currentDesc;
        } else {
            nomeInput.value = '';
        }
    }
    
    let title = 'Item';
    if (normalizedTab === 'pagamento') title = 'Forma de Pagamento';
    else if (normalizedTab === 'especie') title = 'Espécie de Nota';
    else if (normalizedTab === 'servicos') title = 'Serviço';
    
    document.getElementById('genericModalTitle').innerText = 'Cadastrar ' + title;
    document.getElementById('genericSaveBtn').innerText = 'SALVAR ' + title.toUpperCase();
    modal.classList.add('active');
    if (nomeInput) setTimeout(() => nomeInput.focus(), 50);
};

window.handleSearchInput = (el) => {
    const btn = document.getElementById('clearSearchBtn');
    if (btn) btn.style.display = el.value ? 'block' : 'none';
    renderCompras();
};

window.clearSearch = () => {
    const input = document.getElementById('compraSearch');
    if (input) input.value = '';
    const btn = document.getElementById('clearSearchBtn');
    if (btn) btn.style.display = 'none';
    renderCompras();
};

window.clearAllFilters = () => {
    document.getElementById('filterEspecie').value = '';
    document.getElementById('filterFornecedor').value = '';
    document.getElementById('filterPlaca').value = '';
    document.getElementById('filterCentroPai').value = '';
    document.getElementById('filterCusto').value = '';
    document.getElementById('filterPagamento').value = '';
    document.getElementById('compraSearch').value = '';
    const clearBtn = document.getElementById('clearSearchBtn');
    if (clearBtn) clearBtn.style.display = 'none';
    currentPage = 1;

    // Reset dropdowns to initial state
    updateDropdowns();

    const datePresetEl = document.getElementById('filterDatePreset');
    if (datePresetEl) {
        datePresetEl.value = 'month';
        handleDatePresetChange(datePresetEl, true);
    } else {
        renderCompras();
    }
};

window.handleIntelligentFilter = (originId) => {
    currentPage = 1;
    renderCompras();
    updateFilterOptionsDynamically(originId);
};

function updateFilterOptionsDynamically(originId = null) {
    const fStart = document.getElementById('filterDateStart')?.value;
    const fEnd = document.getElementById('filterDateEnd')?.value;
    const fEsp = document.getElementById('filterEspecie')?.value;
    const fForn = document.getElementById('filterFornecedor')?.value;
    const fPlaca = document.getElementById('filterPlaca')?.value;
    const fPai = document.getElementById('filterCentroPai')?.value;
    const fCusto = document.getElementById('filterCusto')?.value;
    const fPgto = document.getElementById('filterPagamento')?.value;

    const filters = {
        start: fStart,
        end: fEnd,
        especie: fEsp,
        fornecedor: fForn,
        placa: fPlaca,
        pai: fPai,
        custo: fCusto,
        pagamento: fPgto
    };

    const selects = {
        filterEspecie: { key: 'especieId', list: config.especiesNota || [], label: 'Todas as Espécies' },
        filterFornecedor: { key: 'fornecedorId', list: config.fornecedores || [], label: 'Todos os Fornecedores' },
        filterPlaca: { key: 'veiculoId', list: vehicles || [], label: 'Todas as Placas', isVehicle: true },
        filterCentroPai: { key: 'parentId', list: (config.centrosCusto || []).filter(c => !c.parentId) || [], label: 'Todos os Centros', isParent: true },
        filterPagamento: { key: 'formaPgtoId', list: config.tiposPgto || [], label: 'Todas as Formas' },
        filterCusto: { key: 'centroCustoId', list: (config.centrosCusto || []).filter(c => !!c.parentId) || [], label: 'Todos os Subcentros', isItem: true }
    };

    Object.keys(selects).forEach(id => {
        const item = selects[id];
        const el = document.getElementById(id);
        if (!el) return;

        const currentVal = el.value;

        const availableRecords = compras.filter(c => {
            const cDate = toStandardYYYYMMDD(c.data || c.data_emissao);
            if (filters.start && cDate < filters.start) return false;
            if (filters.end && cDate > filters.end) return false;
            if (id !== 'filterEspecie' && filters.especie && c.especieId != filters.especie) return false;
            if (id !== 'filterFornecedor' && filters.fornecedor && c.fornecedorId != filters.fornecedor) return false;
            if (id !== 'filterPagamento' && filters.pagamento && c.formaPgtoId != filters.pagamento) return false;
            
            // Filtro Placa
            if (id !== 'filterPlaca' && filters.placa) {
                const hasPlaca = (c.itens || []).some(it => it.veiculoId == filters.placa);
                if (!hasPlaca) return false;
            }

            // Filtro Pai
            if (id !== 'filterCentroPai' && filters.pai) {
                const hasPai = (c.itens || []).some(it => {
                    const cc = (config.centrosCusto || []).find(x => x.id == it.centroCustoId);
                    return cc && cc.parentId == filters.pai;
                });
                if (!hasPai) return false;
            }

            if (id !== 'filterCusto' && filters.custo) {
                 const hasCusto = (c.itens || []).some(it => it.centroCustoId == filters.custo);
                 if (!hasCusto) return false;
            }
            return true;
        });

        let availableIds = [];
        if (item.isItem) {
             availableRecords.forEach(r => {
                 (r.itens || []).forEach(it => {
                     if (it.centroCustoId) availableIds.push(it.centroCustoId);
                 });
             });
        } else if (item.isParent) {
             availableRecords.forEach(r => {
                 (r.itens || []).forEach(it => {
                     const cc = (config.centrosCusto || []).find(x => x.id == it.centroCustoId);
                     if (cc && cc.parentId) availableIds.push(cc.parentId);
                 });
             });
        } else if (item.isVehicle) {
             availableRecords.forEach(r => {
                 (r.itens || []).forEach(it => {
                     if (it.veiculoId) availableIds.push(it.veiculoId);
                 });
             });
        } else {
             availableIds = availableRecords.map(r => r[item.key]);
        }
        const uniqueIds = [...new Set(availableIds.map(String))];

        let html = `<option value="">${item.label}</option>`;
        item.list.forEach(opt => {
            let visible = uniqueIds.includes(String(opt.id));
            
            // Subcentro filter: if Parent is selected, only show children of that parent
            if (id === 'filterCusto' && filters.pai && opt.parentId != filters.pai) {
                visible = false;
            }

            if (String(opt.id) === String(currentVal) || visible) {
                const text = (item.isItem || item.isParent || item.isVehicle) 
                    ? (opt.cod ? `${opt.cod} - ` : '') + (item.isItem ? '↳ ' : '') + (item.isVehicle ? opt.placa : opt.nome) 
                    : opt.nome;
                html += `<option value="${opt.id}" ${String(opt.id) === String(currentVal) ? 'selected' : ''}>${text}</option>`;
            }
        });
        el.innerHTML = html;
    });
}

window.setDashPeriod = (days, btn) => {
    const end = new Date();
    const start = new Date();
    
    if (days === 'month') {
        start.setDate(1);
    } else {
        start.setDate(end.getDate() - days);
    }

    const startEl = document.getElementById('dash_date_start');
    const endEl = document.getElementById('dash_date_end');
    if (startEl) startEl.value = start.toISOString().split('T')[0];
    if (endEl) endEl.value = end.toISOString().split('T')[0];

    document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');

    applyDashboardFilters();
};

window.applyDashboardFilters = () => {
    const start = document.getElementById('dash_date_start')?.value;
    const end = document.getElementById('dash_date_end')?.value;
    const esp = document.getElementById('dash_filter_especie')?.value;
    const forn = document.getElementById('dash_filter_fornecedor')?.value;
    const placa = document.getElementById('dash_filter_placa')?.value;
    const pai = document.getElementById('dash_filter_centro_pai')?.value;
    const cc = document.getElementById('dash_filter_custo')?.value;
    const pgto = document.getElementById('dash_filter_pagamento')?.value;

    const filtered = compras.filter(c => {
        if (start && c.data < start) return false;
        if (end && c.data > end) return false;
        if (esp && c.especieId != esp) return false;
        if (forn && c.fornecedorId != forn) return false;
        if (pgto && c.formaPgtoId != pgto) return false;
        
        if (placa) {
            const hasPlaca = (c.itens || []).some(it => it.veiculoId == placa);
            if (!hasPlaca) return false;
        }

        if (pai) {
            const hasPai = (c.itens || []).some(it => {
                const ccObj = config.centrosCusto.find(x => x.id == it.centroCustoId);
                return ccObj && ccObj.parentId == pai;
            });
            if (!hasPai) return false;
        }

        if (cc) {
            const hasCC = (c.itens || []).some(it => it.centroCustoId == cc);
            if (!hasCC) return false;
        }
        return true;
    });

    updateDashboard(filtered);
    updateDashFilterOptionsDynamically();
};

window.handleDashIntelligentFilter = (originId) => {
    applyDashboardFilters();
};

window.clearDashboardFilters = () => {
    document.getElementById('dash_filter_especie').value = '';
    document.getElementById('dash_filter_fornecedor').value = '';
    document.getElementById('dash_filter_placa').value = '';
    document.getElementById('dash_filter_centro_pai').value = '';
    document.getElementById('dash_filter_custo').value = '';
    document.getElementById('dash_filter_pagamento').value = '';
    
    const btnMonth = Array.from(document.querySelectorAll('.preset-btn')).find(b => b.innerText.includes('Mês Atual'));
    if (btnMonth) setDashPeriod('month', btnMonth);
    else applyDashboardFilters();
};

function updateDashFilterOptionsDynamically(originId = null) {
    const start = document.getElementById('dash_date_start')?.value;
    const end = document.getElementById('dash_date_end')?.value;
    const fEsp = document.getElementById('dash_filter_especie')?.value;
    const fForn = document.getElementById('dash_filter_fornecedor')?.value;
    const fPlaca = document.getElementById('dash_filter_placa')?.value;
    const fPai = document.getElementById('dash_filter_centro_pai')?.value;
    const fCusto = document.getElementById('dash_filter_custo')?.value;
    const fPgto = document.getElementById('dash_filter_pagamento')?.value;

    const filters = { especie: fEsp, fornecedor: fForn, placa: fPlaca, pai: fPai, custo: fCusto, pagamento: fPgto };

    const selects = {
        dash_filter_especie: { key: 'especieId', list: config.especiesNota || [], label: 'Todas as Espécies' },
        dash_filter_fornecedor: { key: 'fornecedorId', list: config.fornecedores || [], label: 'Todos os Fornecedores' },
        dash_filter_placa: { key: 'veiculoId', list: vehicles || [], label: 'Todas as Placas', isVehicle: true },
        dash_filter_centro_pai: { key: 'parentId', list: config.centrosCusto.filter(c => !c.parentId) || [], label: 'Todos os Centros', isParent: true },
        dash_filter_pagamento: { key: 'formaPgtoId', list: config.tiposPgto || [], label: 'Todas as Formas' },
        dash_filter_custo: { key: 'centroCustoId', list: config.centrosCusto.filter(c => !!c.parentId) || [], label: 'Todos os Subcentros', isItem: true }
    };

    Object.keys(selects).forEach(id => {
        const item = selects[id];
        const el = document.getElementById(id);
        if (!el) return;

        const currentVal = el.value;

        // Base filtering for pruning: apply other filters + date range
        const availableRecords = compras.filter(c => {
            if (start && c.data < start) return false;
            if (end && c.data > end) return false;
            
            if (id !== 'dash_filter_especie' && filters.especie && c.especieId != filters.especie) return false;
            if (id !== 'dash_filter_fornecedor' && filters.fornecedor && c.fornecedorId != filters.fornecedor) return false;
            if (id !== 'dash_filter_pagamento' && filters.pagamento && c.formaPgtoId != filters.pagamento) return false;
            
            // Filtro Placa
            if (id !== 'dash_filter_placa' && filters.placa) {
                const hasPlaca = (c.itens || []).some(it => it.veiculoId == filters.placa);
                if (!hasPlaca) return false;
            }

            // Filtro Pai
            if (id !== 'dash_filter_centro_pai' && filters.pai) {
                const hasPai = (c.itens || []).some(it => {
                    const cc = config.centrosCusto.find(x => x.id == it.centroCustoId);
                    return cc && cc.parentId == filters.pai;
                });
                if (!hasPai) return false;
            }

            if (id !== 'dash_filter_custo' && filters.custo) {
                 const hasCusto = (c.itens || []).some(it => it.centroCustoId == filters.custo);
                 if (!hasCusto) return false;
            }
            return true;
        });

        let availableIds = [];
        if (item.isItem) {
             availableRecords.forEach(r => {
                 (r.itens || []).forEach(it => {
                     if (it.centroCustoId) availableIds.push(it.centroCustoId);
                 });
             });
        } else if (item.isParent) {
             availableRecords.forEach(r => {
                 (r.itens || []).forEach(it => {
                     const cc = config.centrosCusto.find(x => x.id == it.centroCustoId);
                     if (cc && cc.parentId) availableIds.push(cc.parentId);
                 });
             });
        } else if (item.isVehicle) {
             availableRecords.forEach(r => {
                 (r.itens || []).forEach(it => {
                     if (it.veiculoId) availableIds.push(it.veiculoId);
                 });
             });
        } else {
             availableIds = availableRecords.map(r => r[item.key]);
        }
        const uniqueIds = [...new Set(availableIds.map(String))];

        let html = `<option value="">${item.label}</option>`;
        item.list.forEach(opt => {
            let visible = uniqueIds.includes(String(opt.id));

            // Subcentro filter: if Parent is selected, only show children of that parent
            if (id === 'dash_filter_custo' && filters.pai && opt.parentId != filters.pai) {
                visible = false;
            }

            if (String(opt.id) === String(currentVal) || visible) {
                const text = (item.isItem || item.isParent || item.isVehicle) 
                    ? (opt.cod ? `${opt.cod} - ` : '') + (item.isItem ? '↳ ' : '') + (item.isVehicle ? opt.placa : opt.nome) 
                    : opt.nome;
                html += `<option value="${opt.id}" ${String(opt.id) === String(currentVal) ? 'selected' : ''}>${text}</option>`;
            }
        });
        el.innerHTML = html;
    });
}

window.changePage = (dir) => {
    currentPage += dir;
    if (currentPage < 1) currentPage = 1;
    renderCompras();
    // Scroll to top of table
    const container = document.querySelector('.table-container');
    if (container) container.scrollTop = 0;
};

window.goToPage = (page) => {
    currentPage = page;
    renderCompras();
    const container = document.querySelector('.table-container');
    if (container) container.scrollTop = 0;
};

function updatePaginationUI(total, start, end) {
    const pInfo = document.getElementById('paginationInfo');
    const pNumbers = document.getElementById('pageNumbers');
    const btnPrev = document.getElementById('btnPrevPage');
    const btnNext = document.getElementById('btnNextPage');
    
    if (!pInfo || !pNumbers) return;
    
    const actualEnd = Math.min(end, total);
    pInfo.innerText = total > 0 ? `Mostrando ${start + 1}-${actualEnd} de ${total} registros` : 'Nenhum registro encontrado';
    
    const totalPages = Math.ceil(total / pageSize) || 1;
    btnPrev.disabled = currentPage === 1;
    btnNext.disabled = currentPage === totalPages;

    let html = '';
    
    // Logic to show page numbers (max 5 around current)
    const pages = [1, currentPage - 1, currentPage, currentPage + 1, totalPages];
    const uniquePages = [...new Set(pages)].filter(p => p > 0 && p <= totalPages).sort((a,b) => a - b);
    
    let lastP = 0;
    uniquePages.forEach(p => {
        if (lastP && p - lastP > 1) html += '<span style="color:var(--text-muted); padding: 0 5px;">...</span>';
        const activeClass = p === currentPage ? 'active' : '';
        html += `<div class="page-num ${activeClass}" onclick="goToPage(${p})">${p}</div>`;
        lastP = p;
    });
    
    pNumbers.innerHTML = html;
}

window.deleteCompra = async (id) => {
    if (!canDo('compras_historico', 'delete')) {
        alert('Você não tem permissão para excluir compras.');
        return;
    }
    const compra = compras.find(c => String(c.id) === String(id));
    if (!compra) return;

    if (compra.integradoFinanceiro === true || compra.integrado_financeiro === true) {
        alert('⚠️ Operação bloqueada: Esta nota fiscal já está integrada com o setor Financeiro e não pode ser excluída.\n\nÉ necessário excluir os lançamentos correspondentes no módulo Financeiro para que ela retorne e possa ser excluída.');
        return;
    }

    window.openPinModal(async () => {
        const success = await rollbackInventory(compra);
        if (!success) return;
        
        // NOVIDADE: Limpar vínculos de manutenção ao excluir a nota
        await rollbackMaintenance(compra);
        
        const idx = compras.findIndex(c => c.id == id);
        if (idx !== -1) {
            compras.splice(idx, 1);

            if (supabaseClient) {
                try {
                    const sId = String(id);
                    // Reverter SOMENTE os itens da O.S. faturados por esta nota (preserva itens de outras NFs em O.S. parcial)
                    try {
                        const nowIsoRev = new Date().toISOString();
                        const affectedOsIds = new Set();
                        if (compra.manutencao_os_id) affectedOsIds.add(String(compra.manutencao_os_id));

                        const { data: billedItems, error: bSelErr } = await supabaseClient
                            .from('manutencao_os_itens')
                            .select('id, os_id')
                            .eq('compra_id', sId);

                        if (bSelErr && isOsPartialSchemaMissing(bSelErr)) {
                            const revertPayload = { status: 'ABERTA', compra_id: null, numero_nota: null, faturada_em: null, updated_at: nowIsoRev };
                            if (compra.manutencao_os_id) {
                                await supabaseClient.from('manutencao_ordens_servico').update(revertPayload).eq('id', compra.manutencao_os_id);
                            } else {
                                await supabaseClient.from('manutencao_ordens_servico').update(revertPayload).eq('compra_id', sId);
                            }
                        } else if (!bSelErr) {
                            if (billedItems && billedItems.length > 0) {
                                billedItems.forEach(bi => { if (bi.os_id) affectedOsIds.add(String(bi.os_id)); });
                                await supabaseClient.from('manutencao_os_itens').update({
                                    status: 'PENDENTE', compra_id: null, numero_nota: null, concluido_em: null, concluido_por: null
                                }).in('id', billedItems.map(bi => bi.id));
                            }
                            for (const osIdAff of affectedOsIds) {
                                const { data: osHead } = await supabaseClient.from('manutencao_ordens_servico').select('status, faturada_em').eq('id', osIdAff).maybeSingle();
                                const { data: remItems } = await supabaseClient.from('manutencao_os_itens').select('status, compra_id, numero_nota').eq('os_id', osIdAff);
                                const nextSt = computeOsStatusFromItems(remItems || [], osHead?.status || 'ABERTA');
                                const fatItems = (remItems || []).filter(i => String(i.status || '').toUpperCase() === 'FATURADO');
                                const mergedNotas = fatItems.reduce((acc, i) => mergeOsNotaNumbers(acc, i.numero_nota), null);
                                const lastComp = fatItems.length > 0 ? fatItems[fatItems.length - 1].compra_id : null;
                                await supabaseClient.from('manutencao_ordens_servico').update({
                                    status: nextSt,
                                    compra_id: lastComp,
                                    numero_nota: mergedNotas,
                                    faturada_em: (nextSt === 'FATURADA' || nextSt === 'PARCIAL') ? (osHead?.faturada_em || nowIsoRev) : null,
                                    updated_at: nowIsoRev
                                }).eq('id', osIdAff);
                            }
                        }
                    } catch (revOsErr) {
                        console.warn('[Compras -> O.S.] Aviso ao reabrir O.S. na exclusão da nota:', revOsErr);
                    }
                    // Cascading delete is set in SQL for items, additions and installments
                    await supabaseClient.from('compras').delete().eq('id', sId);
                    
                    const fornObj = config.fornecedores.find(f => f.id == compra.fornecedorId);
                    const fornNome = fornObj ? fornObj.nome : 'Fornecedor';
                    if (typeof window.registrarLog === 'function') {
                        window.registrarLog('compras', 'EXCLUSÃO', `DETALHE: Excluiu Nota Fiscal Nº ${compra.numeroNota || id} - Fornecedor: ${fornNome} (Valor: R$ ${compra.valorTotal})`);
                    }
                } catch (err) {
                    console.error("❌ Erro ao deletar no Supabase:", err);
                }
            }

            renderCompras();
            updateDashboard();
            alert('Nota excluída com sucesso e estoque revertido.');
        }
    });
};

window.handleCustomDateChange = async () => {
    const startInput = document.getElementById('filterDateStart');
    const endInput = document.getElementById('filterDateEnd');
    const sDate = startInput ? startInput.value : '';
    const eDate = endInput ? endInput.value : '';

    if (sDate || eDate) {
        if (typeof window.showLoader === 'function') window.showLoader();
        try {
            await loadCompras(sDate, eDate);
        } finally {
            if (typeof window.hideLoader === 'function') window.hideLoader();
        }
    }
    currentPage = 1;
    renderCompras();
    updateFilterOptionsDynamically('filterDateStart');
};

window.handleDatePresetChange = (el, triggerFetch = true) => {
    const val = el ? el.value : 'month';
    const container = document.getElementById('customDateContainer');
    const monthContainer = document.getElementById('specificMonthContainer');
    const monthInput = document.getElementById('filterSpecificMonth');
    const startInput = document.getElementById('filterDateStart');
    const endInput = document.getElementById('filterDateEnd');
    
    if (!startInput || !endInput) return;

    if (container) container.style.display = val === 'custom' ? 'flex' : 'none';
    if (monthContainer) monthContainer.style.display = val === 'specificMonth' ? 'flex' : 'none';
    
    if (val === 'specificMonth') {
        const today = new Date();
        const defMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
        if (monthInput && !monthInput.value) {
            monthInput.value = defMonth;
        }
        const curM = (monthInput && monthInput.value) ? monthInput.value : defMonth;
        const [yStr, mStr] = curM.split('-');
        const y = parseInt(yStr, 10);
        const m = parseInt(mStr, 10);
        const lastDay = new Date(y, m, 0).getDate();
        startInput.value = `${y}-${String(m).padStart(2, '0')}-01`;
        endInput.value = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    } else if (val !== 'custom') {
        if (val === 'all') {
            startInput.value = '';
            endInput.value = '';
        } else {
            const today = new Date();
            let startStr = '';
            let endStr = '';
            
            if (val === 'month') {
                const y = today.getFullYear();
                const m = today.getMonth();
                const lastDay = new Date(y, m + 1, 0).getDate();
                startStr = `${y}-${String(m + 1).padStart(2, '0')}-01`;
                endStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
            } else if (val === '15days') {
                const start = new Date();
                start.setDate(today.getDate() - 15);
                startStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
                endStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
            } else if (val === 'lastMonth') {
                const y = today.getFullYear();
                const m = today.getMonth();
                const prevDate = new Date(y, m - 1, 1);
                const py = prevDate.getFullYear();
                const pm = prevDate.getMonth();
                const lastDay = new Date(py, pm + 1, 0).getDate();
                startStr = `${py}-${String(pm + 1).padStart(2, '0')}-01`;
                endStr = `${py}-${String(pm + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
            } else if (val === 'nextMonth') {
                const y = today.getFullYear();
                const m = today.getMonth();
                const nextDate = new Date(y, m + 1, 1);
                const ny = nextDate.getFullYear();
                const nm = nextDate.getMonth();
                const lastDay = new Date(ny, nm + 1, 0).getDate();
                startStr = `${ny}-${String(nm + 1).padStart(2, '0')}-01`;
                endStr = `${ny}-${String(nm + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
            }
            
            startInput.value = startStr;
            endInput.value = endStr;
        }
    }
    
    if (triggerFetch) {
        const s = startInput.value;
        const e = endInput.value;
        if (val === 'custom' && !s && !e) {
            handleIntelligentFilter('filterDatePreset');
        } else {
            loadCompras(s, e).then(() => {
                handleIntelligentFilter('filterDatePreset');
            });
        }
    } else {
        handleIntelligentFilter('filterDatePreset');
    }
};

window.handleSpecificMonthChange = (monthVal) => {
    if (!monthVal) return;
    const [yStr, mStr] = monthVal.split('-');
    const y = parseInt(yStr, 10);
    const m = parseInt(mStr, 10);
    const lastDay = new Date(y, m, 0).getDate();
    const startInput = document.getElementById('filterDateStart');
    const endInput = document.getElementById('filterDateEnd');
    if (startInput && endInput) {
        startInput.value = `${y}-${String(m).padStart(2, '0')}-01`;
        endInput.value = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        loadCompras(startInput.value, endInput.value).then(() => {
            handleIntelligentFilter('filterDatePreset');
        });
    }
};

console.log("🛠️ Compras.js: CARREGAMENTO CONCLUÍDO COM SUCESSO!");


// ==========================================
// MÓDULO DE INTEGRAÇÃO COM FINANCEIRO
// ==========================================
// Helpers de formatação locais
function toStandardYYYYMMDD(dateStr) {
    if (!dateStr) return '';
    const cleanStr = String(dateStr).trim();
    if (!cleanStr) return '';
    
    // DD/MM/YYYY -> YYYY-MM-DD
    if (/^\d{2}\/\d{2}\/\d{4}/.test(cleanStr)) {
        const parts = cleanStr.split('/');
        return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }
    
    // YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}/.test(cleanStr)) {
        return cleanStr.substring(0, 10);
    }
    
    // Fallback using parseDateRobust
    try {
        const d = parseDateRobust(cleanStr);
        if (!d || isNaN(d.getTime())) return '';
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    } catch (e) {
        return '';
    }
}

function getCurrentUserDisplayName() {
    if (window.currentUserAccess && window.currentUserAccess.email) {
        return window.currentUserAccess.email;
    }
    if (window.currentUser && window.currentUser.email) {
        return window.currentUser.email;
    }
    const cachedEmail = localStorage.getItem('user_email');
    if (cachedEmail) return cachedEmail;
    if (window.currentUserAccess && window.currentUserAccess.nome_completo) {
        return window.currentUserAccess.nome_completo;
    }
    if (window.currentUser && window.currentUser.user_metadata && window.currentUser.user_metadata.nome_completo) {
        return window.currentUser.user_metadata.nome_completo;
    }
    const cachedName = localStorage.getItem('user_name');
    if (cachedName) return cachedName;
    return 'ADMINISTRADOR';
}



function formatDateBR(dateStr) {
    if (!dateStr) return '';
    const d = parseDateRobust(dateStr);
    if (!d || isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString('pt-BR');
}

function formatDateTimeBR(dateStr) {
    if (!dateStr) return '';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return String(dateStr);
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        const hours = String(d.getHours()).padStart(2, '0');
        const minutes = String(d.getMinutes()).padStart(2, '0');
        return `${day}/${month}/${year} às ${hours}:${minutes}`;
    } catch (e) {
        return String(dateStr);
    }
}

function formatCurrency(value) {
    return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

let comprasParaIntegracao = [];
let integracaoSort = { key: 'data_vencimento', dir: 'asc' };

function getVencimentoCompra(comp) {
    if (!comp) return null;
    const isParcelado = comp.financeiro_parcelado || (comp.qtd_parcelas && comp.qtd_parcelas > 1);
    if (isParcelado) {
        if (comp.parcelasData && comp.parcelasData.length > 0) {
            // Busca estritamente a Parcela Nº 1 por numero_parcela, ou a primeira do array ordenado por parcela
            const parcs = [...comp.parcelasData].sort((a, b) => (a.numero_parcela || 0) - (b.numero_parcela || 0));
            const p1 = parcs.find(p => p.numero_parcela === 1) || parcs[0];
            const firstDate = p1 ? (p1.data || p1.data_vencimento) : null;
            if (firstDate) return firstDate;
        }
        if (comp.data_vencimento || comp.vencimento) {
            return comp.data_vencimento || comp.vencimento;
        }
        if (comp.data_emissao) {
            const d = parseDateRobust(comp.data_emissao);
            if (d) {
                const p1 = new Date(d);
                p1.setMonth(p1.getMonth() + 1);
                return p1.toISOString().split('T')[0];
            }
        }
    }
    return comp.data_vencimento || comp.vencimento || comp.data_emissao;
}

function renderIntegracaoThead() {
    const tableEl = document.querySelector('#view-integracao table');
    if (!tableEl) return;
    const thead = tableEl.querySelector('thead');
    if (!thead) return;

    let savedWidths = {};
    try {
        savedWidths = JSON.parse(localStorage.getItem('integracao_col_widths') || '{}');
    } catch (e) {}

    const defaultWidths = {
        chk: '38px',
        data_emissao: '82px',
        data_vencimento: '82px',
        numero_nota: '88px',
        fornecedor: '230px',
        forma_pagamento: '110px',
        parcelado: '78px',
        valor_total: '105px',
        situacao: '140px'
    };

    const cols = [
        { key: 'chk', label: `<input type="checkbox" id="chkAllIntegracao" onclick="toggleSelectAllIntegracao(this)">`, canSort: false, width: '38px', align: 'center' },
        { key: 'data_emissao', label: 'Data Emissão', canSort: true, width: '82px', align: 'center' },
        { key: 'data_vencimento', label: 'Vencimento', canSort: true, width: '82px', align: 'center' },
        { key: 'numero_nota', label: 'Nº Nota', canSort: true, width: '88px' },
        { key: 'fornecedor', label: 'Fornecedor', canSort: true, width: '230px' },
        { key: 'forma_pagamento', label: 'Forma Pgto', canSort: true, width: '110px' },
        { key: 'parcelado', label: 'Parcelado?', canSort: true, width: '78px', align: 'center' },
        { key: 'valor_total', label: 'Valor Total', canSort: true, width: '105px', align: 'right' },
        { key: 'situacao', label: 'Situação / Origem', canSort: false, width: '140px' }
    ];

    thead.innerHTML = `<tr>${cols.map(c => {
        const isCurrent = integracaoSort.key === c.key || (integracaoSort.key === 'data' && c.key === 'data_emissao');
        let icon = '';
        if (c.canSort) {
            if (isCurrent) {
                icon = integracaoSort.dir === 'asc'
                    ? '<i data-lucide="chevron-up" style="width:13px; color:var(--primary);"></i>'
                    : '<i data-lucide="chevron-down" style="width:13px; color:var(--primary);"></i>';
            } else {
                icon = '<i data-lucide="chevrons-up-down" style="width:11px; opacity:0.25;"></i>';
            }
        }

        const alignStyle = c.align === 'center' ? 'text-align:center;' : (c.align === 'right' ? 'text-align:right;' : '');
        const justify = c.align === 'center' ? 'center' : (c.align === 'right' ? 'flex-end' : 'flex-start');
        
        const effectiveWidth = savedWidths[c.key] ? (savedWidths[c.key] + 'px') : (defaultWidths[c.key] || c.width || '100px');
        const widthAttr = `width: ${effectiveWidth}; min-width: ${effectiveWidth};`;
        const sortAttr = c.canSort ? `onclick="handleIntegracaoSort('${c.key}')" style="cursor:pointer; user-select:none; ${widthAttr} ${alignStyle}"` : `style="${widthAttr} ${alignStyle}"`;
        const classAttr = isCurrent ? 'class="active-sort"' : '';

        return `<th data-col-key="${c.key}" ${sortAttr} ${classAttr}>
            <div style="display:flex; align-items:center; gap:0.35rem; justify-content: ${justify}; overflow: hidden; text-overflow: ellipsis;">
                <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${c.label}</span>
                ${icon ? `<span class="sort-icon-wrapper" style="display:flex; align-items:center; flex-shrink: 0;">${icon}</span>` : ''}
            </div>
        </th>`;
    }).join('')}</tr>`;

    if (window.lucide) lucide.createIcons();
    makeTableResizable(tableEl, 'integracao_col_widths');
}

window.handleIntegracaoSort = (key) => {
    if (window._isTableResizing || window._justFinishedResizing) return;
    if (integracaoSort.key === key || (integracaoSort.key === 'data' && key === 'data_emissao')) {
        integracaoSort.dir = integracaoSort.dir === 'asc' ? 'desc' : 'asc';
    } else {
        integracaoSort.key = key;
        integracaoSort.dir = 'asc';
    }
    renderIntegracaoTableOnly();
};

function renderIntegracaoTableOnly() {
    renderIntegracaoThead();

    const tbody = document.getElementById('tbodyIntegracao');
    if (!tbody) return;

    if (comprasParaIntegracao.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align: center; padding: 2rem; color: var(--text-muted);">Nenhuma nota pendente de integração.</td></tr>';
        return;
    }

    // Ordenar cópia do array conforme integracaoSort
    const sorted = [...comprasParaIntegracao].sort((a, b) => {
        let valA, valB;
        switch (integracaoSort.key) {
            case 'data_emissao':
            case 'data': {
                const dA = parseDateRobust(a.data_emissao);
                const dB = parseDateRobust(b.data_emissao);
                valA = dA ? dA.getTime() : 0;
                valB = dB ? dB.getTime() : 0;
                break;
            }
            case 'data_vencimento':
            case 'vencimento': {
                const dA = parseDateRobust(getVencimentoCompra(a));
                const dB = parseDateRobust(getVencimentoCompra(b));
                valA = dA ? dA.getTime() : 0;
                valB = dB ? dB.getTime() : 0;
                break;
            }
            case 'numero_nota': {
                valA = (a.numero_nota || '').toString().toLowerCase();
                valB = (b.numero_nota || '').toString().toLowerCase();
                return integracaoSort.dir === 'asc'
                    ? valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' })
                    : valB.localeCompare(valA, undefined, { numeric: true, sensitivity: 'base' });
            }
            case 'fornecedor': {
                const fornA = config.fornecedores.find(f => f.id === a.fornecedor_id);
                const fornB = config.fornecedores.find(f => f.id === b.fornecedor_id);
                valA = (fornA ? fornA.nome : 'Sem Fornecedor').toLowerCase();
                valB = (fornB ? fornB.nome : 'Sem Fornecedor').toLowerCase();
                return integracaoSort.dir === 'asc'
                    ? valA.localeCompare(valB, 'pt-BR')
                    : valB.localeCompare(valA, 'pt-BR');
            }
            case 'forma_pagamento': {
                const pgtoA = config.tiposPgto.find(p => p.id === a.forma_pagamento_id);
                const pgtoB = config.tiposPgto.find(p => p.id === b.forma_pagamento_id);
                valA = (pgtoA ? pgtoA.nome : 'N/A').toLowerCase();
                valB = (pgtoB ? pgtoB.nome : 'N/A').toLowerCase();
                return integracaoSort.dir === 'asc'
                    ? valA.localeCompare(valB, 'pt-BR')
                    : valB.localeCompare(valA, 'pt-BR');
            }
            case 'parcelado': {
                valA = a.financeiro_parcelado ? (a.qtd_parcelas || 1) : 0;
                valB = b.financeiro_parcelado ? (b.qtd_parcelas || 1) : 0;
                break;
            }
            case 'valor_total': {
                valA = Number(a.valor_total || 0);
                valB = Number(b.valor_total || 0);
                break;
            }
            default:
                valA = a[integracaoSort.key];
                valB = b[integracaoSort.key];
        }

        const mult = integracaoSort.dir === 'asc' ? 1 : -1;
        if (valA < valB) return -1 * mult;
        if (valA > valB) return 1 * mult;
        return 0;
    });

    tbody.innerHTML = '';
    sorted.forEach(comp => {
        const forn = config.fornecedores.find(f => f.id === comp.fornecedor_id);
        const fornecedorNome = forn ? forn.nome : 'Sem Fornecedor';
        
        const pgto = config.tiposPgto.find(p => p.id === comp.forma_pagamento_id);
        const formaNome = pgto ? pgto.nome : 'N/A';
        
        const vencDate = getVencimentoCompra(comp);
        const displayVenc = vencDate ? formatDateBR(vencDate) : '---';
        const isParcelado = comp.financeiro_parcelado || (comp.qtd_parcelas && comp.qtd_parcelas > 1);

        const isRetornoFinanceiro = comp.retorno_integracao || (comp.observacoes && comp.observacoes.includes('[RETORNO FINANCEIRO:'));
        const motivoRetorno = comp.motivo_retorno_integracao || (comp.observacoes && comp.observacoes.includes('[RETORNO FINANCEIRO:') ? 'Excluído no Setor Financeiro' : '');

        const tr = document.createElement('tr');
        if (isRetornoFinanceiro) {
            tr.style.background = 'rgba(239, 68, 68, 0.04)';
        }

        tr.innerHTML = `
            <td style="text-align: center; vertical-align: middle;"><input type="checkbox" class="chk-integracao" value="${comp.id}"></td>
            <td style="text-align: center; white-space: nowrap;"><span style="font-size:0.75rem; font-weight:700;">${formatDateBR(comp.data_emissao)}</span></td>
            <td style="text-align: center; white-space: nowrap; font-weight: 600; color: #f59e0b; font-size: 0.74rem;">
                ${displayVenc}
                ${isParcelado ? `<span style="display:block; font-size:0.58rem; color:#f59e0b; font-weight:700;">(1ª Parcela)</span>` : ''}
            </td>
            <td style="font-weight: 700; font-size: 0.75rem; white-space: nowrap;">${comp.numero_nota || 'S/N'}</td>
            <td style="font-weight: 700; font-size: 0.74rem;" title="${fornecedorNome}">${fornecedorNome}</td>
            <td style="white-space: nowrap;"><span class="badge" style="background: rgba(255,255,255,0.08); font-size:0.68rem; padding: 2px 6px;">${formaNome}</span></td>
            <td style="text-align: center; white-space: nowrap; font-size: 0.72rem;">${comp.financeiro_parcelado ? `<span style="font-weight:800; color:#10b981;">Sim (${comp.qtd_parcelas}x)</span>` : '<span style="color:var(--text-muted);">Não</span>'}</td>
            <td style="font-weight: 800; font-size: 0.80rem; color: #10b981; text-align: right; white-space: nowrap;">${formatCurrency(comp.valor_total)}</td>
            <td style="white-space: nowrap;">
                ${isRetornoFinanceiro ? `
                    <span style="display:inline-flex; align-items:center; gap:3px; font-size:0.62rem; font-weight:800; padding:2px 6px; border-radius:4px; background:rgba(239,68,68,0.15); color:#ef4444; border:1px solid rgba(239,68,68,0.3);" title="${motivoRetorno}">
                        <i data-lucide="alert-circle" style="width:11px; height:11px;"></i> RETORNO FIN.
                    </span>
                ` : `
                    <span style="font-size:0.70rem; color:var(--text-muted); font-weight:600;">Pendente de Envio</span>
                `}
            </td>
        `;
        tbody.appendChild(tr);
    });

    if (window.lucide) lucide.createIcons();
}

async function renderIntegracao() {
    const tbody = document.getElementById('tbodyIntegracao');
    if (tbody) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align: center; padding: 2rem;">Carregando notas pendentes...</td></tr>';
    }
    renderIntegracaoThead();
    
    try {
        console.log("🔍 Buscando notas não integradas diretamente do banco...");
        const { data, error } = await supabaseClient
            .from('compras')
            .select('*')
            .or('integrado_financeiro.eq.false,integrado_financeiro.is.null')
            .order('data_emissao', { ascending: false });
            
        if (error) throw error;
        
        console.log(`🔍 Notas não integradas carregadas: ${data ? data.length : 0} registros`);
        
        const rawCompras = data || [];
        const compraIds = rawCompras.map(c => c.id);
        let cloudParcs = [];
        if (compraIds.length > 0) {
            const { data: parcsData } = await supabaseClient
                .from('compra_parcelas')
                .select('*')
                .in('compra_id', compraIds)
                .order('numero_parcela', { ascending: true });
            cloudParcs = parcsData || [];
        }

        // Filter out individual Vales because they are integrated via the consolidated NF
        // and filter out purchases paid with Cartão de Crédito (not integrated with financeiro)
        comprasParaIntegracao = rawCompras.filter(comp => {
            const esp = config.especiesNota.find(e => e.id === comp.especie_id);
            const especieNome = esp ? esp.nome.toUpperCase() : '';
            if (especieNome === 'VALE') return false;

            const pgto = config.tiposPgto.find(p => p.id === comp.forma_pagamento_id);
            if (pgto && pgto.nome) {
                const formaNome = pgto.nome.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                if (formaNome.includes('CARTAO DE CREDITO') || formaNome.includes('CARTAO CREDITO') || (formaNome.includes('CARTAO') && formaNome.includes('CREDITO'))) {
                    return false;
                }
            }

            return true;
        }).map(comp => {
            const parcs = cloudParcs
                .filter(p => p.compra_id === comp.id)
                .sort((a, b) => (a.numero_parcela || 0) - (b.numero_parcela || 0))
                .map(p => ({
                    numero_parcela: p.numero_parcela,
                    data: p.data_vencimento,
                    valor: parseFloat(p.valor)
                }));
            return {
                ...comp,
                parcelasData: parcs
            };
        });

        renderIntegracaoTableOnly();
        
    } catch (err) {
        console.error('Erro ao buscar notas pendentes:', err);
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 2rem; color: #ef4444;">Erro ao carregar dados: ${err.message || err}</td></tr>`;
        }
    }
}
window.renderIntegracao = renderIntegracao;

window.toggleSelectAllIntegracao = (el) => {
    const isChecked = el ? el.checked : (document.getElementById('chkAllIntegracao')?.checked || false);
    const chks = document.querySelectorAll('.chk-integracao');
    chks.forEach(chk => chk.checked = isChecked);
};

window.integrarAoFinanceiro = async () => {
    if (typeof canDo === 'function' && !canDo('compras_integracao', 'add') && !canDo('compras_integracao', 'edit')) {
        alert('Você não possui permissão para integrar compras ao financeiro.');
        return;
    }
    const chks = document.querySelectorAll('.chk-integracao:checked');
    if (chks.length === 0) {
        alert('Selecione ao menos uma nota para integrar.');
        return;
    }
    
    if (!confirm(`Confirma a integração de ${chks.length} nota(s) para o Financeiro?`)) return;
    
    const originalText = document.querySelector('#view-integracao .btn-primary').innerHTML;
    document.querySelector('#view-integracao .btn-primary').innerHTML = '<i data-lucide="loader" class="spin"></i> Processando...';
    
    try {
        const ids = Array.from(chks).map(chk => chk.value);
        let notasIntegradasFull = []; 
        
        for (const id of ids) {
            const comp = comprasParaIntegracao.find(c => c.id === id);
            if (!comp) continue;
            
            let lancamentos = [];
            const forn = config.fornecedores.find(f => f.id === comp.fornecedor_id);
            const fornecedorNome = forn ? forn.nome : 'Fornecedor não especificado';
            
            const esp = (config.especiesNota || []).find(e => e.id === comp.especie_id || e.id === comp.especieId);
            const especieNome = esp ? esp.nome : (comp.especie_nota || comp.tipo_nota || '');

            const pgto = (config.tiposPgto || []).find(p => p.id === comp.forma_pagamento_id || p.id === comp.formaPagamentoId);
            const formaPagamentoNome = pgto ? pgto.nome : (comp.forma_pagamento && comp.forma_pagamento.length < 36 ? comp.forma_pagamento : '');

            let prazoDias = comp.prazo_pagamento;
            if (!prazoDias && comp.data_emissao && comp.data_vencimento) {
                const dEmissao = new Date(comp.data_emissao + 'T00:00:00');
                const dVenc = new Date(comp.data_vencimento + 'T00:00:00');
                if (!isNaN(dEmissao.getTime()) && !isNaN(dVenc.getTime())) {
                    prazoDias = Math.max(0, Math.round((dVenc - dEmissao) / (1000 * 60 * 60 * 24)));
                }
            }

            if (comp.financeiro_parcelado) {
                // Buscar parcelas
                const { data: parcelas, error: parcError } = await supabaseClient
                    .from('compra_parcelas')
                    .select('*')
                    .eq('compra_id', id)
                    .order('numero_parcela', { ascending: true });
                    
                if (parcError) throw parcError;
                
                if (parcelas && parcelas.length > 0) {
                    let idx = 1;
                    for (const p of parcelas) {
                        const numParc = p.numero_parcela || idx;
                        lancamentos.push({
                            tipo: 'PAGAR',
                            descricao: `Referente NF ${comp.numero_nota || 'S/N'} (Parc ${numParc}/${comp.qtd_parcelas}) - ${fornecedorNome}`,
                            entidade_nome: fornecedorNome,
                            valor_total: p.valor,
                            data_vencimento: p.data_vencimento,
                            status: 'ABERTO',
                            status_aprovacao: 'PENDENTE',
                            compra_id: comp.id,
                            origem_modulo: 'COMPRAS',
                            setor_origem: comp.setor_origem || 'Setor de Compras',
                            forma_pagamento: formaPagamentoNome || comp.forma_pagamento_id,
                            centro_custo_id: comp.centro_custo_id,
                            categoria_id: comp.categoria_id,
                            num_nf: comp.numero_nota || null,
                            tipo_nota: especieNome || null,
                            especie_id: comp.especie_id || null,
                            data_emissao: comp.data_emissao || null,
                            data_competencia: comp.data_competencia || comp.data_emissao || null,
                            prazo_pagamento: prazoDias || null
                        });
                        idx++;
                    }
                } else if (comp.qtd_parcelas > 1) {
                    // FALLBACK: Se o banco estiver sem registros das parcelas, dividimos o valor total em parcelas mensais
                    console.log(`⚠️ Sem parcelas no banco. Gerando ${comp.qtd_parcelas} parcelas dinamicamente...`);
                    const baseValue = Number((comp.valor_total / comp.qtd_parcelas).toFixed(2));
                    let somaDiferenca = comp.valor_total - (baseValue * comp.qtd_parcelas);
                    
                    const dateOrigin = new Date(comp.data_vencimento || comp.data_emissao || new Date());
                    
                    for (let i = 1; i <= comp.qtd_parcelas; i++) {
                        const dueDate = new Date(dateOrigin);
                        dueDate.setMonth(dueDate.getMonth() + (i - 1)); // Incrementa o mês sequencialmente
                        
                        // Ajusta a diferença de centavos na última parcela
                        const valorParcela = (i === comp.qtd_parcelas) ? Number((baseValue + somaDiferenca).toFixed(2)) : baseValue;
                        
                        lancamentos.push({
                            tipo: 'PAGAR',
                            descricao: `Referente NF ${comp.numero_nota || 'S/N'} (Parc ${i}/${comp.qtd_parcelas}) - ${fornecedorNome}`,
                            entidade_nome: fornecedorNome,
                            valor_total: valorParcela,
                            data_vencimento: dueDate.toISOString().split('T')[0],
                            status: 'ABERTO',
                            status_aprovacao: 'PENDENTE',
                            compra_id: comp.id,
                            origem_modulo: 'COMPRAS',
                            setor_origem: comp.setor_origem || 'Setor de Compras',
                            forma_pagamento: formaPagamentoNome || comp.forma_pagamento_id,
                            centro_custo_id: comp.centro_custo_id,
                            categoria_id: comp.categoria_id,
                            num_nf: comp.numero_nota || null,
                            tipo_nota: especieNome || null,
                            especie_id: comp.especie_id || null,
                            data_emissao: comp.data_emissao || null,
                            data_competencia: comp.data_competencia || comp.data_emissao || null,
                            prazo_pagamento: prazoDias || null
                        });
                    }
                } else {
                     lancamentos.push({
                        tipo: 'PAGAR',
                        descricao: `Referente NF ${comp.numero_nota || 'S/N'} - ${fornecedorNome}`,
                        entidade_nome: fornecedorNome,
                        valor_total: comp.valor_total,
                        data_vencimento: comp.data_vencimento || comp.data_emissao,
                        status: 'ABERTO',
                        status_aprovacao: 'PENDENTE',
                        compra_id: comp.id,
                        origem_modulo: 'COMPRAS',
                        setor_origem: comp.setor_origem || 'Setor de Compras',
                        forma_pagamento: formaPagamentoNome || comp.forma_pagamento_id,
                        centro_custo_id: comp.centro_custo_id,
                        categoria_id: comp.categoria_id,
                        num_nf: comp.numero_nota || null,
                        tipo_nota: especieNome || null,
                        especie_id: comp.especie_id || null,
                        data_emissao: comp.data_emissao || null,
                        data_competencia: comp.data_competencia || comp.data_emissao || null,
                        prazo_pagamento: prazoDias || null
                     });
                }
            } else {
                // A vista
                lancamentos.push({
                    tipo: 'PAGAR',
                    descricao: `Referente NF ${comp.numero_nota || 'S/N'} - ${fornecedorNome}`,
                    entidade_nome: fornecedorNome,
                    valor_total: comp.valor_total,
                    data_vencimento: comp.data_vencimento || comp.data_emissao,
                    status: 'ABERTO',
                    status_aprovacao: 'PENDENTE',
                    compra_id: comp.id,
                    origem_modulo: 'COMPRAS',
                    setor_origem: comp.setor_origem || 'Setor de Compras',
                    forma_pagamento: formaPagamentoNome || comp.forma_pagamento_id,
                    centro_custo_id: comp.centro_custo_id,
                    categoria_id: comp.categoria_id,
                    num_nf: comp.numero_nota || null,
                    tipo_nota: especieNome || null,
                    especie_id: comp.especie_id || null,
                    data_emissao: comp.data_emissao || null,
                    data_competencia: comp.data_competencia || comp.data_emissao || null,
                    prazo_pagamento: prazoDias || null
                });
            }
            
            const { data: insertedLancamentos, error: finError } = await supabaseClient.from('fin_lancamentos').insert(lancamentos).select();
            if (finError) throw finError;

            // Tentar vincular itens da compra no fin_lancamento_itens
            try {
                const { data: compraItens } = await supabaseClient.from('compra_itens').select('*').eq('compra_id', comp.id);
                if (compraItens && compraItens.length > 0 && insertedLancamentos && insertedLancamentos.length > 0) {
                    let finItens = [];
                    for (const lanc of insertedLancamentos) {
                        for (const ci of compraItens) {
                            finItens.push({
                                lancamento_id: lanc.id,
                                descricao: ci.produto || ci.descricao || ci.nome || 'Item da Compra',
                                quantidade: ci.quantidade || 1,
                                valor_unitario: ci.valor_unitario || ci.valor_total || 0,
                                tipo: (ci.tipo === 'servico' || ci.tipo === 'SERVICO') ? 'SERVICO' : 'PRODUTO'
                            });
                        }
                    }
                    if (finItens.length > 0) {
                        await supabaseClient.from('fin_lancamento_itens').insert(finItens);
                    }
                }
            } catch (eItens) {
                console.warn("Aviso ao vincular itens no fin_lancamento_itens:", eItens);
            }
            
            const cleanObs = (comp.observacoes || '').replace(/\[RETORNO FINANCEIRO:[^\]]*\]\s*/g, '');
            const updatePayload = { 
                integrado_financeiro: true, 
                data_integracao: new Date().toISOString(),
                retorno_integracao: false,
                motivo_retorno_integracao: null
            };

            let { error: updError } = await supabaseClient.from('compras')
                .update(updatePayload)
                .eq('id', comp.id);

            if (updError && (updError.message.includes('retorno_integracao') || updError.message.includes('motivo_retorno_integracao'))) {
                updError = (await supabaseClient.from('compras')
                    .update({ 
                        integrado_financeiro: true, 
                        data_integracao: new Date().toISOString(),
                        observacoes: cleanObs
                    })
                    .eq('id', comp.id)).error;
            }
            if (updError) throw updError;
            
            // Atualizar estado local para refletir na aba imediatamente
            const localComp = compras.find(c => c.id === comp.id);
            if (localComp) {
                localComp.integrado_financeiro = true;
                localComp.integradoFinanceiro = true;
                localComp.data_integracao = new Date().toISOString();
                localComp.dataIntegracao = localComp.data_integracao;
                localComp.retorno_integracao = false;
                localComp.retornoIntegracao = false;
                localComp.motivo_retorno_integracao = null;
            }

            if (typeof window.registrarLog === 'function') {
                window.registrarLog('compras', 'INTEGRAÇÃO', `DETALHE: [ID: ${comp.id}] [NF: ${comp.numero_nota || 'S/N'}] Integrou nota ao módulo Financeiro - Fornecedor: ${fornecedorNome} | Valor: R$ ${parseFloat(comp.valor_total || 0).toFixed(2)}`);
            }
            
            const isParcelado = comp.financeiro_parcelado || (comp.qtd_parcelas && comp.qtd_parcelas > 1);
            let vencimentoRaw = getVencimentoCompra(comp) || comp.data_vencimento || comp.data_emissao;
            if (lancamentos && lancamentos.length > 0 && lancamentos[0].data_vencimento) {
                vencimentoRaw = lancamentos[0].data_vencimento;
            }
            const vencimentoText = formatDateBR(vencimentoRaw) + (isParcelado ? ' (1ª Parcela)' : '');

            // Plano de Contas
            let planoContas = 'NÃO ESPECIFICADO';
            const catId = comp.categoria_id || comp.categoriaId;
            if (catId) {
                const cat = (config.categorias || []).find(x => x.id == catId);
                if (cat) {
                    const cod = cat.codigo || cat.cod;
                    planoContas = cod ? `${cod} - ${cat.nome}` : cat.nome;
                }
            }

            const responsavel = comp.usuario_registro || comp.responsavel || comp.created_by_name || comp.usuario || 'ADMINISTRADOR';

            notasIntegradasFull.push({
                nota: comp.numero_nota || 'S/N',
                fornecedor: fornecedorNome,
                data: comp.data_emissao,
                dataVencimento: vencimentoRaw,
                dataVencimentoText: vencimentoText,
                valor: comp.valor_total,
                parcelamento: isParcelado ? `Sim (${comp.qtd_parcelas || 1}x)` : 'Não',
                formaPagamento: formaPagamentoNome,
                planoContas: planoContas,
                responsavel: responsavel
            });
        }
        
        alert(`Integração de ${notasIntegradasFull.length} nota(s) concluída com sucesso! Gerando termo PDF...`);
        gerarTermoIntegracaoPDF(notasIntegradasFull);
        renderIntegracao();
        
    } catch (err) {
        console.error('Erro na integração:', err);
        alert('Ocorreu um erro ao gerar a integração: ' + err.message);
    } finally {
        document.querySelector('#view-integracao .btn-primary').innerHTML = originalText;
        if (window.lucide) lucide.createIcons();
    }
};

window.baixarSemIntegrar = async () => {
    if (typeof canDo === 'function' && !canDo('compras_integracao', 'edit')) {
        alert('Você não possui permissão para dar baixa em compras.');
        return;
    }
    const chks = document.querySelectorAll('.chk-integracao:checked');
    if (chks.length === 0) {
        alert('Selecione ao menos uma nota para baixar.');
        return;
    }
    
    if (!confirm(`Deseja baixar ${chks.length} nota(s) selecionada(s) como JÁ PAGAS?\n\nElas sumirão da lista de integração e serão marcadas como baixadas (não gerando lançamentos no financeiro).`)) return;
    
    try {
        const ids = Array.from(chks).map(chk => chk.value);
        const now = new Date().toISOString();
        
        for (const id of ids) {
            const updatePayload = { 
                integrado_financeiro: true, 
                data_integracao: now,
                baixado_sem_integrar: true
            };

            let { error: updError } = await supabaseClient.from('compras')
                .update(updatePayload)
                .eq('id', id);
                
            // Fallback caso a coluna baixado_sem_integrar não exista no banco de dados
            if (updError && (updError.message.includes('baixado_sem_integrar') || updError.code === 'PGRST204')) {
                delete updatePayload.baixado_sem_integrar;
                const res = await supabaseClient.from('compras')
                    .update(updatePayload)
                    .eq('id', id);
                updError = res.error;
            }

            if (updError) throw updError;
            
            const localComp = compras.find(c => c.id === id);
            if (localComp) {
                localComp.integrado_financeiro = true;
                localComp.integradoFinanceiro = true;
                localComp.data_integracao = now;
                localComp.dataIntegracao = now;
                localComp.baixado_sem_integrar = true;
                localComp.baixadoSemIntegrar = true;
            }

            if (typeof window.registrarLog === 'function') {
                window.registrarLog('compras', 'BAIXA DIRETA', `DETALHE: [ID: ${id}] [NF: ${localComp?.numeroNota || localComp?.numero_nota || 'S/N'}] Baixou nota diretamente como paga sem integrar ao Financeiro`);
            }
        }
        
        alert(`${ids.length} nota(s) baixada(s) com sucesso!`);
        renderIntegracao();
        
    } catch (err) {
        console.error('Erro ao baixar notas:', err);
        alert('Ocorreu um erro ao baixar as notas: ' + err.message);
    }
};

function gerarTermoIntegracaoPDF(notas) {
    if (!window.jspdf) {
        alert('Biblioteca de PDF não carregada.');
        return;
    }

    // Ordenar da data mais próxima do vencimento para a mais distante (crescente)
    notas.sort((a, b) => {
        const dA = a.dataVencimento ? new Date(a.dataVencimento).getTime() : (a.data ? new Date(a.data).getTime() : 0);
        const dB = b.dataVencimento ? new Date(b.dataVencimento).getTime() : (b.data ? new Date(b.data).getTime() : 0);
        return dA - dB;
    });

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'pt', 'a4'); // Retrato ('p')

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    let cursorY = 30;

    // Cabeçalho
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('TERMO DE INTEGRAÇÃO - COMPRAS > FINANCEIRO', pageWidth / 2, cursorY, { align: 'center' });
    
    cursorY += 16;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    const dataHora = new Date().toLocaleString('pt-BR');
    doc.text(`Data e Hora da Integração: ${dataHora}`, pageWidth / 2, cursorY, { align: 'center' });
    doc.setTextColor(0, 0, 0);
    
    cursorY += 20;
    
    const tableData = notas.map(n => [
        formatDateBR(n.data),
        n.dataVencimentoText || formatDateBR(n.dataVencimento || n.data),
        n.nota,
        n.fornecedor,
        n.planoContas || 'NÃO ESPECIFICADO',
        n.formaPagamento || '-',
        n.parcelamento,
        formatCurrency(n.valor)
    ]);
    
    let totalSoma = notas.reduce((acc, n) => acc + Number(n.valor), 0);
    
    doc.autoTable({
        startY: cursorY,
        margin: { left: 25, right: 25, top: 25, bottom: 35 },
        head: [['Emissão', 'Vencimento', 'Nº Nota', 'Fornecedor', 'Plano de Contas', 'Forma Pgto', 'Parc.', 'Valor Total']],
        body: tableData,
        theme: 'grid',
        styles: { fontSize: 7.5, cellPadding: 3, overflow: 'linebreak', textColor: [15, 23, 42] },
        headStyles: { fillColor: [5, 150, 105], fontSize: 8, fontStyle: 'bold', halign: 'left', textColor: [255, 255, 255] },
        columnStyles: {
            0: { cellWidth: 50, halign: 'center' },   // Emissão
            1: { cellWidth: 68, halign: 'center' },   // Vencimento
            2: { cellWidth: 65 },                     // Nº Nota
            3: { cellWidth: 'auto', fontSize: 6.8 },  // Fornecedor (fonte reduzida)
            4: { cellWidth: 110, fontSize: 6.8 },     // Plano de Contas (fonte reduzida)
            5: { cellWidth: 55, halign: 'left' },     // Forma Pgto
            6: { cellWidth: 35, halign: 'center' },    // Parc.
            7: { cellWidth: 57, halign: 'right' }      // Valor Total
        },
        foot: [[
            { content: 'TOTAL INTEGRADO:', colSpan: 7, styles: { halign: 'right', fontStyle: 'bold', fontSize: 8.5 } },
            { content: formatCurrency(totalSoma), styles: { halign: 'right', fontStyle: 'bold', fontSize: 8.5 } }
        ]],
        footStyles: { fillColor: [240, 253, 244], textColor: [4, 120, 87] }
    });
    
    // Posicionamento dinâmico das assinaturas para evitar quebra de página
    let sigY = doc.lastAutoTable.finalY + 35;
    if (sigY + 40 > pageHeight - 25) {
        sigY = pageHeight - 45;
    }
    
    doc.setLineWidth(0.5);
    doc.setDrawColor(148, 163, 184);
    
    // Assinatura Compras
    const xCompras = 50;
    doc.line(xCompras, sigY, xCompras + 160, sigY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Setor de Compras', xCompras + 80, sigY + 12, { align: 'center' });
    
    // Assinatura Financeiro
    const xFin = pageWidth - 50 - 160;
    doc.line(xFin, sigY, xFin + 160, sigY);
    doc.text('Setor Financeiro', xFin + 80, sigY + 12, { align: 'center' });
    
    doc.save(`Termo_Integracao_Financeiro_${new Date().getTime()}.pdf`);
}

// === CHECK SIMILAR RECENT ITEM (30 DAYS RULE) ===
function normalizeStr(str) {
    if (!str) return '';
    return str.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w\s]/g, '');
}

function areDescriptionsSimilar(desc1, desc2) {
    const d1 = normalizeStr(desc1);
    const d2 = normalizeStr(desc2);
    if (!d1 || !d2) return false;
    
    // Words to exclude because they are very common verbs or generic terms in maintenance context
    const genericWords = new Set([
        'troca', 'reparo', 'conserto', 'manutencao', 'ajuste', 'revisao', 'limpeza', 
        'aplicacao', 'aplicada', 'aplicado', 'para', 'com', 'sem', 'sob', 
        'novo', 'nova', 'novos', 'novas', 'geral', 'parcial', 'peca', 'pecas', 
        'servico', 'servicos', 'mao', 'obra', 'maodeobra', 'trocar', 'substituicao',
        'instalacao', 'recondicionado', 'recondicionamento', 'recarga', 'teste', 'diagnostico',
        'oleo', 'filtro', 'fluido', 'aditivo', 'kit', 'jogo', 'par'
    ]);
    
    // Direct match
    if (d1 === d2) return true;
    
    // Split into words of length >= 3
    const words1 = d1.split(/\s+/).filter(w => w.length >= 3);
    const words2 = d2.split(/\s+/).filter(w => w.length >= 3);
    
    // Filter out the generic words
    const nonGeneric1 = words1.filter(w => !genericWords.has(w));
    const nonGeneric2 = words2.filter(w => !genericWords.has(w));
    
    // If there are no specific words left in either description, they cannot be considered similar
    if (nonGeneric1.length === 0 || nonGeneric2.length === 0) {
        return false;
    }
    
    // Check if they share at least one specific/non-generic word
    const sharedNonGeneric = nonGeneric1.filter(w => nonGeneric2.includes(w));
    if (sharedNonGeneric.length >= 1) return true;
    
    return false;
}

function parseDateRobust(dateStr) {
    if (!dateStr) return new Date();
    if (dateStr instanceof Date) return dateStr;
    
    const cleanStr = String(dateStr).trim();
    if (!cleanStr) return new Date();
    
    // If it contains T, parse directly
    if (cleanStr.includes('T')) return new Date(cleanStr);
    
    // YYYY-MM-DD format
    if (/^\d{4}-\d{2}-\d{2}/.test(cleanStr)) {
        return new Date(cleanStr.substring(0, 10) + 'T12:00:00');
    }
    
    // DD/MM/YYYY format
    if (/^\d{2}\/\d{2}\/\d{4}/.test(cleanStr)) {
        const parts = cleanStr.split('/');
        return new Date(`${parts[2]}-${parts[1]}-${parts[0]}T12:00:00`);
    }
    
    return new Date(cleanStr);
}

function checkSimilarRecentItem(row) {
    if (!row) return;
    
    const typeBtn = row.querySelector('.type-btn.active');
    const isServico = typeBtn?.innerText.trim().toUpperCase() === 'SERVIÇO';
    
    const prodDesc = isServico 
        ? (row.querySelector('.item-servico-desc')?.value || '').trim() 
        : (row.querySelector('.item-produto-search')?.value || '').trim();
        
    const vehicleId = (row.querySelector('.item-veiculo')?.value || '').trim();
    const vehiclePlate = (row.querySelector('.item-veiculo-search')?.value || '').trim().toUpperCase();
    const alertDiv = row.querySelector('.item-warning-alert');
    
    if (!alertDiv) return;
    
    // If we don't have enough info, hide the alert
    if (!prodDesc || (!vehicleId && !vehiclePlate)) {
        alertDiv.style.display = 'none';
        return;
    }
    
    // Date of the purchase being filled
    const dateInputVal = document.getElementById('dataCompra')?.value;
    const currentDate = parseDateRobust(dateInputVal);
    
    let foundPastItem = null;
    
    for (const c of compras) {
        if (c.id && editId && String(c.id) === String(editId)) continue; // Skip current purchase if editing
        
        const pastDate = parseDateRobust(c.data);
        if (isNaN(pastDate.getTime())) continue;
        
        const diffTime = currentDate.getTime() - pastDate.getTime();
        const diffDays = diffTime / (1000 * 60 * 60 * 24);
        
        // Match items within last 30 days (0 to 30 days in the past)
        if (diffDays >= 0 && diffDays <= 30) {
            const pastItems = c.itens || c.items || [];
            for (const item of pastItems) {
                // Determine past vehicle plate
                const pastVeh = vehicles.find(v => String(v.id) === String(item.veiculoId));
                const pastVehPlate = pastVeh ? pastVeh.placa.trim().toUpperCase() : '';
                
                // Match vehicle by id or plate text
                const sameVehicle = (item.veiculoId && vehicleId && String(item.veiculoId) === String(vehicleId)) || 
                                    (pastVehPlate && vehiclePlate && pastVehPlate === vehiclePlate);
                
                if (sameVehicle) {
                    if (areDescriptionsSimilar(prodDesc, item.produto)) {
                        const pastForn = (config.fornecedores || []).find(f => String(f.id) === String(c.fornecedorId));
                        const pastFornName = pastForn ? pastForn.nome : 'Não identificado';
                        
                        foundPastItem = {
                            data: c.data,
                            produto: item.produto,
                            nota: c.numeroNota,
                            dias: Math.round(diffDays),
                            fornecedor: pastFornName
                        };
                        break;
                    }
                }
            }
        }
        if (foundPastItem) break;
    }
    
    if (foundPastItem) {
        const textSpan = alertDiv.querySelector('.warning-text');
        if (textSpan) {
            textSpan.innerText = `Aviso: Peça/Serviço similar ("${foundPastItem.produto}") já executado para este veículo em ${parseDateRobust(foundPastItem.data).toLocaleDateString('pt-BR')} (há ${foundPastItem.dias} dias, Fornecedor: ${foundPastItem.fornecedor}, Nota #${foundPastItem.nota}).`;
        }
        alertDiv.style.display = 'flex';
        if (window.lucide) lucide.createIcons();
    } else {
        alertDiv.style.display = 'none';
    }
}
window.checkSimilarRecentItem = checkSimilarRecentItem;

let pinCallback = null;
let currentPinChallenge = "";

window.openPinModal = function(callback, options = {}) {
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

    // Custom labels if provided
    const titleEl = modal.querySelector('h2');
    const msgEl = modal.querySelector('p');
    const confirmBtn = modal.querySelector('button[onclick="confirmPin()"]');
    const iconCircle = modal.querySelector('.icon-circle');
    const detailsEl = document.getElementById('pinDiffDetails');
    if (titleEl) titleEl.innerText = options.title || 'Confirmação de Segurança';
    if (msgEl) msgEl.innerText = options.msg || 'Insira o código abaixo para confirmar a exclusão:';
    if (confirmBtn) {
        confirmBtn.innerText = options.btnText || 'CONFIRMAR EXCLUSÃO';
        confirmBtn.style.background = options.btnBg || '#ef4444';
    }
    if (iconCircle) {
        iconCircle.style.background = options.iconBg || 'rgba(239, 68, 68, 0.1)';
        iconCircle.style.color = options.iconColor || '#ef4444';
        iconCircle.style.boxShadow = options.iconColor ? `0 0 20px ${options.iconColor}33` : '0 0 20px rgba(239, 68, 68, 0.2)';
    }
    if (detailsEl) {
        if (options.detailsHtml) {
            detailsEl.innerHTML = options.detailsHtml;
            detailsEl.style.display = 'block';
        } else {
            detailsEl.innerHTML = '';
            detailsEl.style.display = 'none';
        }
    }

    modal.classList.add('active');
    setTimeout(() => {
        const first = document.querySelector('.pin-field[data-index="0"]');
        if (first) first.focus();
    }, 100);
};

window.movePinFocus = function(input) {
    input.value = String(input.value || '').replace(/\D/g, '').slice(0, 1);
    if (input.value.length === 1) {
        const next = input.nextElementSibling;
        if (next && next.classList.contains('pin-field')) {
            next.focus();
        }
    }
};

window.handlePinKeydown = function(e, input) {
    if (e.key === 'Backspace' && !input.value) {
        const prev = input.previousElementSibling;
        if (prev && prev.classList.contains('pin-field')) {
            prev.focus();
        }
    } else if (e.key === 'Enter') {
        e.preventDefault();
        window.confirmPin();
    }
};

window.confirmPin = function() {
    let pin = "";
    document.querySelectorAll('.pin-field').forEach(input => pin += input.value);
    
    if (pin === currentPinChallenge) {
        window.closeModal('pinModal');
        if (typeof pinCallback === 'function') pinCallback();
        pinCallback = null;
    } else {
        document.querySelectorAll('.pin-field').forEach(input => {
            input.classList.add('error');
            input.value = '';
        });
        const first = document.querySelector('.pin-field[data-index="0"]');
        if (first) first.focus();
        alert('Código Incorreto! Tente novamente.');
    }
};

window.closeModal = function(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('active');
};

// ==========================================
// MÓDULO DE VALES E CONSOLIDAÇÃO DE FECHAMENTO
// ==========================================

let valesSelecionados = new Set();
let valesSort = { key: 'data', dir: 'desc' };

function renderValesThead() {
    const tableEl = document.querySelector('#view-vales table');
    if (!tableEl) return;
    const thead = tableEl.querySelector('thead');
    if (!thead) return;

    let savedWidths = {};
    try {
        savedWidths = JSON.parse(localStorage.getItem('vales_col_widths') || '{}');
    } catch (e) {}

    const defaultWidths = {
        chk: '38px',
        data: '78px',
        numeroNota: '95px',
        fornecedor: '240px',
        placa: '95px',
        valorTotal: '95px',
        situacao: '135px'
    };

    const cols = [
        { key: 'chk', label: `<input type="checkbox" id="chkAllVales" onclick="toggleSelectAllVales(this)">`, canSort: false, width: '38px', align: 'center' },
        { key: 'data', label: 'Data', canSort: true, width: '78px', align: 'center' },
        { key: 'numeroNota', label: 'Nº Nota / Vale', canSort: true, width: '95px' },
        { key: 'fornecedor', label: 'Fornecedor', canSort: true, width: '240px' },
        { key: 'placa', label: 'Placa', canSort: true, width: '95px' },
        { key: 'valorTotal', label: 'Valor Vale', canSort: true, width: '95px', align: 'right' },
        { key: 'situacao', label: 'Faturamento / Situação', canSort: false, width: '135px' }
    ];

    thead.innerHTML = `<tr>${cols.map(c => {
        const isCurrent = valesSort.key === c.key;
        let icon = '';
        if (c.canSort) {
            if (isCurrent) {
                icon = valesSort.dir === 'asc'
                    ? '<i data-lucide="chevron-up" style="width:13px; color:var(--primary);"></i>'
                    : '<i data-lucide="chevron-down" style="width:13px; color:var(--primary);"></i>';
            } else {
                icon = '<i data-lucide="chevrons-up-down" style="width:11px; opacity:0.25;"></i>';
            }
        }

        const alignStyle = c.align === 'center' ? 'text-align:center;' : (c.align === 'right' ? 'text-align:right;' : '');
        const justify = c.align === 'center' ? 'center' : (c.align === 'right' ? 'flex-end' : 'flex-start');
        
        const effectiveWidth = savedWidths[c.key] ? (savedWidths[c.key] + 'px') : (defaultWidths[c.key] || c.width || '100px');
        const widthAttr = `width: ${effectiveWidth}; min-width: ${effectiveWidth};`;
        const sortAttr = c.canSort ? `onclick="handleValesSort('${c.key}')" style="cursor:pointer; user-select:none; ${widthAttr} ${alignStyle}"` : `style="${widthAttr} ${alignStyle}"`;
        const classAttr = isCurrent ? 'class="active-sort"' : '';

        return `<th data-col-key="${c.key}" ${sortAttr} ${classAttr}>
            <div style="display:flex; align-items:center; gap:0.35rem; justify-content: ${justify}; overflow: hidden; text-overflow: ellipsis;">
                <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${c.label}</span>
                ${icon ? `<span class="sort-icon-wrapper" style="display:flex; align-items:center; flex-shrink: 0;">${icon}</span>` : ''}
            </div>
        </th>`;
    }).join('')}</tr>`;

    if (window.lucide) lucide.createIcons();
    makeTableResizable(tableEl, 'vales_col_widths');
}

window.handleValesSort = (key) => {
    if (window._isTableResizing || window._justFinishedResizing) return;
    if (valesSort.key === key) {
        valesSort.dir = valesSort.dir === 'asc' ? 'desc' : 'asc';
    } else {
        valesSort.key = key;
        valesSort.dir = 'asc';
    }
    renderVales();
};

window.handleValesDatePresetChange = (el) => {
    const val = el ? el.value : 'month';
    const container = document.getElementById('customValesDateContainer');
    const startInput = document.getElementById('filterValesDateStart');
    const endInput = document.getElementById('filterValesDateEnd');
    
    if (!startInput || !endInput) return;

    if (container) {
        container.style.display = val === 'custom' ? 'flex' : 'none';
    }
    
    if (val !== 'custom') {
        const today = new Date();
        let startStr = '';
        let endStr = '';
        
        if (val === 'month') {
            const y = today.getFullYear();
            const m = today.getMonth();
            const lastDay = new Date(y, m + 1, 0).getDate();
            startStr = `${y}-${String(m + 1).padStart(2, '0')}-01`;
            endStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        } else if (val === '15days') {
            const start = new Date();
            start.setDate(today.getDate() - 15);
            startStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
            endStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        } else if (val === 'lastMonth') {
            const y = today.getFullYear();
            const m = today.getMonth();
            const prevDate = new Date(y, m - 1, 1);
            const py = prevDate.getFullYear();
            const pm = prevDate.getMonth();
            const lastDay = new Date(py, pm + 1, 0).getDate();
            startStr = `${py}-${String(pm + 1).padStart(2, '0')}-01`;
            endStr = `${py}-${String(pm + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        } else if (val === 'nextMonth') {
            const y = today.getFullYear();
            const m = today.getMonth();
            const nextDate = new Date(y, m + 1, 1);
            const ny = nextDate.getFullYear();
            const nm = nextDate.getMonth();
            const lastDay = new Date(ny, nm + 1, 0).getDate();
            startStr = `${ny}-${String(nm + 1).padStart(2, '0')}-01`;
            endStr = `${ny}-${String(nm + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        }
        
        startInput.value = startStr;
        endInput.value = endStr;
    }
    
    renderVales();
};

async function renderVales() {
    const tbody = document.getElementById('tbodyVales');
    if (!tbody) return;

    valesSelecionados.clear();
    const chkAll = document.getElementById('chkAllVales');
    if (chkAll) chkAll.checked = false;

    renderValesThead();
    tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 2rem;">Carregando vales...</td></tr>';

    try {
        const queryValesVal = document.getElementById('valesSearch')?.value.toLowerCase() || '';
        const statusFilter = document.getElementById('filterValesStatus')?.value || 'PENDENTE';
        
        const presetEl = document.getElementById('filterValesDatePreset');
        if (presetEl && presetEl.value !== 'custom' && (!document.getElementById('filterValesDateStart')?.value || !document.getElementById('filterValesDateEnd')?.value)) {
            handleValesDatePresetChange(presetEl);
            return;
        }

        const dateStart = document.getElementById('filterValesDateStart')?.value || '';
        const dateEnd = document.getElementById('filterValesDateEnd')?.value || '';

        // Get Vales. Species name = "VALE"
        const valeSpecies = config.especiesNota.find(e => e.nome.toUpperCase() === 'VALE');
        if (!valeSpecies) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 2rem; color: #ef4444;">Espécie "Vale" não cadastrada no sistema. Cadastre-a na aba Cadastro.</td></tr>';
            return;
        }

        // Buscar vales diretamente do banco de dados (autônomo da aba histórico)
        let query = supabaseClient.from('compras').select('*').eq('especie_id', valeSpecies.id);
        if (dateStart) query = query.gte('data_emissao', dateStart);
        if (dateEnd) query = query.lte('data_emissao', dateEnd);
        
        const { data: cloudVales, error: valesErr } = await query.order('data_emissao', { ascending: false });
        if (valesErr) throw valesErr;

        // Se houver vales, buscar os itens para possibilitar pesquisa por veículo/placa e produto
        const valeIds = (cloudVales || []).map(v => v.id);
        let cloudItensVales = [];
        if (valeIds.length > 0) {
            const { data: itensRes } = await supabaseClient.from('compra_itens').select('*').in('compra_id', valeIds);
            cloudItensVales = itensRes || [];
        }

        const mappedVales = (cloudVales || []).map(c => {
            const rawVal = c.valor_total != null ? c.valor_total : c.valorTotal;
            const parsedVal = typeof rawVal === 'number' ? rawVal : (parseFloat(String(rawVal || 0).replace(/\s/g, '').replace(/\./g, '').replace(',', '.')) || 0);
            return {
                ...c,
                id: c.id,
                numeroNota: c.numero_nota || c.numeroNota,
                especieId: c.especie_id || c.especieId,
                fornecedorId: c.fornecedor_id || c.fornecedorId,
                data: toStandardYYYYMMDD(c.data_emissao || c.data),
                valorTotal: parsedVal,
                valor_total: parsedVal,
                parentFaturamentoId: c.parent_faturamento_id || c.parentFaturamentoId,
                itens: (cloudItensVales || []).filter(it => it.compra_id === c.id).map(it => ({
                    produto: it.produto,
                    veiculoId: it.vinculo_veiculo_id
                }))
            };
        });

        window.currentValesData = mappedVales;

        // 1. Populate supplier filter dynamically
        const supplierSelect = document.getElementById('filterValesFornecedor');
        let selectedFornecedor = '';
        if (supplierSelect) {
            const currentSelected = supplierSelect.value;
            let valesForFilter = mappedVales;
            if (statusFilter === 'PENDENTE') {
                valesForFilter = valesForFilter.filter(c => !c.parentFaturamentoId && !c.parent_faturamento_id);
            } else if (statusFilter === 'FATURADO') {
                valesForFilter = valesForFilter.filter(c => !!c.parentFaturamentoId || !!c.parent_faturamento_id);
            }
            const supplierIdsWithVales = new Set(valesForFilter.map(c => c.fornecedorId));
            const suppliersWithVales = config.fornecedores.filter(f => supplierIdsWithVales.has(f.id));
            
            supplierSelect.innerHTML = '<option value="">Todos os Fornecedores</option>' +
                suppliersWithVales.map(f => `<option value="${f.id}">${f.nome}</option>`).join('');
            
            if (currentSelected && suppliersWithVales.some(f => f.id === currentSelected)) {
                supplierSelect.value = currentSelected;
                selectedFornecedor = currentSelected;
            }
        }

        // Filter vales
        let list = mappedVales;

        if (selectedFornecedor) {
            list = list.filter(c => c.fornecedorId === selectedFornecedor);
        }

        if (statusFilter === 'PENDENTE') {
            list = list.filter(c => !c.parentFaturamentoId);
        } else if (statusFilter === 'FATURADO') {
            list = list.filter(c => !!c.parentFaturamentoId);
        }

        if (queryValesVal) {
            list = list.filter(c => {
                const fornName = (config.fornecedores.find(f => f.id === c.fornecedorId)?.nome || '').toLowerCase();
                const noteNum = (c.numeroNota || '').toLowerCase();
                const hasItemMatch = c.itens?.some(it => {
                    const veicName = vehicles.find(v => v.id === it.veiculoId)?.placa || '';
                    return (it.produto || '').toLowerCase().includes(queryValesVal) || veicName.toLowerCase().includes(queryValesVal);
                });
                return noteNum.includes(queryValesVal) || fornName.includes(queryValesVal) || hasItemMatch;
            });
        }

        if (list.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 2rem; color: var(--text-muted);">Nenhum vale encontrado com os filtros selecionados.</td></tr>';
            updateValesKPIs();
            return;
        }

        // --- APLICAR ORDENAÇÃO NOS VALES ---
        list.sort((a, b) => {
            let valA, valB;
            switch (valesSort.key) {
                case 'data':
                    valA = new Date(a.data + 'T12:00:00');
                    valB = new Date(b.data + 'T12:00:00');
                    break;
                case 'valorTotal':
                    valA = parseFloat(a.valorTotal) || 0;
                    valB = parseFloat(b.valorTotal) || 0;
                    break;
                case 'numeroNota':
                    valA = (a.numeroNota || '').toString();
                    valB = (b.numeroNota || '').toString();
                    return valesSort.dir === 'asc' 
                        ? valA.localeCompare(valB, undefined, {numeric: true}) 
                        : valB.localeCompare(valA, undefined, {numeric: true});
                case 'fornecedor':
                    valA = (config.fornecedores.find(f => f.id == a.fornecedorId)?.nome || '').toLowerCase();
                    valB = (config.fornecedores.find(f => f.id == b.fornecedorId)?.nome || '').toLowerCase();
                    break;
                case 'placa':
                    valA = a.itens?.[0]?.veiculoId ? (vehicles.find(v => v.id === a.itens[0].veiculoId)?.placa || '').toLowerCase() : '';
                    valB = b.itens?.[0]?.veiculoId ? (vehicles.find(v => v.id === b.itens[0].veiculoId)?.placa || '').toLowerCase() : '';
                    break;
                default:
                    valA = (a[valesSort.key] || '').toString().toLowerCase();
                    valB = (b[valesSort.key] || '').toString().toLowerCase();
            }

            if (valA < valB) return valesSort.dir === 'asc' ? -1 : 1;
            if (valA > valB) return valesSort.dir === 'asc' ? 1 : -1;
            return 0;
        });

        tbody.innerHTML = '';
        list.forEach(c => {
            const forn = config.fornecedores.find(f => String(f.id) === String(c.fornecedorId || c.fornecedor_id));
            const fornNome = forn ? forn.nome : 'Sem Fornecedor';
            const placa = c.itens?.[0]?.veiculoId ? (vehicles.find(v => String(v.id) === String(c.itens[0].veiculoId))?.placa || 'N/A') : 'N/A';
            const checked = valesSelecionados.has(String(c.id)) ? 'checked' : '';
            
            // Se já faturado, mostra o link/badge da NF final
            let statusHtml = '';
            if (c.parentFaturamentoId) {
                if (c.parentFaturamentoId === 'MANUAL' || (c.parentFaturamentoId && c.parentFaturamentoId.toString().startsWith('MANUAL-'))) {
                    statusHtml = `<span class="badge" style="background: rgba(148,163,184,0.15); color: #94a3b8; border: 1px solid rgba(148,163,184,0.3);">Faturado Manual (Legado)</span>`;
                } else {
                    const parentNf = compras.find(p => String(p.id) === String(c.parentFaturamentoId));
                    const parentNum = parentNf ? parentNf.numeroNota : 'NF';
                    statusHtml = `<span class="badge" style="background: rgba(16,185,129,0.15); color: #10b981; border: 1px solid rgba(16,185,129,0.3);">Faturado (NF #${parentNum})</span>`;
                }
            } else {
                statusHtml = `<span class="badge" style="background: rgba(245,158,11,0.15); color: #f59e0b; border: 1px solid rgba(245,158,11,0.3);">Em Aberto (Pendente)</span>`;
            }

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td style="text-align: center; vertical-align: middle;">
                    ${c.parentFaturamentoId ? '' : `<input type="checkbox" class="chk-vale" value="${c.id}" ${checked} onchange="handleSelectVale('${c.id}', this)">`}
                </td>
                <td style="text-align: center; white-space: nowrap;"><span style="font-size:0.75rem; font-weight:700;">${formatDateBR(c.data)}</span></td>
                <td style="font-weight: 700; font-size:0.75rem; white-space: nowrap;">${c.numeroNota || 'S/N'}</td>
                <td style="font-weight: 700; font-size:0.74rem;" title="${fornNome}">${fornNome}</td>
                <td style="white-space: nowrap;"><span class="badge" style="background: rgba(255,255,255,0.05); font-size:0.68rem; padding:1px 6px;">${placa}</span></td>
                <td style="font-weight: 800; font-size:0.80rem; color: #818cf8; text-align: right; white-space: nowrap;">${formatCurrency(c.valorTotal)}</td>
                <td style="white-space: nowrap;">${statusHtml}</td>
            `;
            if (!c.parentFaturamentoId) {
                tr.style.cursor = 'pointer';
                tr.onclick = (e) => {
                    if (e.target.type === 'checkbox') return;
                    const chk = tr.querySelector('.chk-vale');
                    if (chk) {
                        chk.checked = !chk.checked;
                        window.handleSelectVale(c.id, chk);
                    }
                };
            }
            tbody.appendChild(tr);
        });

        updateValesKPIs();
    } catch (err) {
        console.error('Erro ao renderizar vales:', err);
        tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 2rem; color: #ef4444;">Erro ao renderizar: ${err.message}</td></tr>`;
    }
}
window.renderVales = renderVales;

window.handleSelectVale = (id, el) => {
    const sId = String(id);
    if (el.checked) {
        valesSelecionados.add(sId);
    } else {
        valesSelecionados.delete(sId);
    }
    updateValesKPIs();
};

window.toggleSelectAllVales = (el) => {
    const isChecked = el.checked;
    const checkboxes = document.querySelectorAll('#tbodyVales .chk-vale');
    checkboxes.forEach(chk => {
        chk.checked = isChecked;
        const sVal = String(chk.value);
        if (isChecked) {
            valesSelecionados.add(sVal);
        } else {
            valesSelecionados.delete(sVal);
        }
    });
    updateValesKPIs();
};

function getValeById(id) {
    const sId = String(id);
    const inVales = (window.currentValesData || []).find(x => String(x.id) === sId);
    if (inVales) return inVales;
    return (compras || []).find(x => String(x.id) === sId);
}

function updateValesKPIs() {
    const totalEl = document.getElementById('vales_sel_total_valor');
    const countEl = document.getElementById('vales_sel_total_count');
    const btnFaturar = document.getElementById('btnFaturarVales');
    if (!totalEl || !countEl) return;

    let total = 0;
    let fornecedorUnico = null;
    let fornecedoresMultiplos = false;

    valesSelecionados.forEach(id => {
        const c = getValeById(id);
        if (c) {
            total += parseFloat(c.valorTotal || c.valor_total) || 0;
            const fId = String(c.fornecedorId || c.fornecedor_id || '');
            if (fornecedorUnico === null) {
                fornecedorUnico = fId;
            } else if (fornecedorUnico !== fId) {
                fornecedoresMultiplos = true;
            }
        }
    });

    totalEl.innerText = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    countEl.innerText = valesSelecionados.size;

    const btnMarcar = document.getElementById('btnMarcarFaturado');

    if (valesSelecionados.size > 0 && !fornecedoresMultiplos) {
        btnFaturar.style.display = 'flex';
        btnFaturar.title = "";
        if (btnMarcar) btnMarcar.style.display = 'flex';
    } else {
        btnFaturar.style.display = 'none';
        if (btnMarcar) btnMarcar.style.display = 'none';
        if (fornecedoresMultiplos) {
            alert('Atenção: Selecione apenas vales do mesmo fornecedor para faturar consolidado.');
            valesSelecionados.clear();
            const chkAll = document.getElementById('chkAllVales');
            if (chkAll) chkAll.checked = false;
            document.querySelectorAll('#tbodyVales .chk-vale').forEach(chk => chk.checked = false);
            updateValesKPIs();
        }
    }
}

window.openFaturamentoValesModal = async () => {
    if (typeof canDo === 'function' && !canDo('compras_vales', 'add') && !canDo('compras_vales', 'edit')) {
        alert('Você não possui permissão para faturar vales.');
        return;
    }
    if (valesSelecionados.size === 0) return;
    
    const firstId = Array.from(valesSelecionados)[0];
    const firstVale = getValeById(firstId);
    if (!firstVale) return;

    const fornId = firstVale.fornecedorId || firstVale.fornecedor_id;
    const forn = config.fornecedores.find(f => String(f.id) === String(fornId));
    const fornNome = forn ? forn.nome : 'Sem Fornecedor';

    let total = 0;
    valesSelecionados.forEach(id => {
        const c = getValeById(id);
        if (c) total += parseFloat(c.valorTotal || c.valor_total) || 0;
    });

    document.getElementById('fatValesFornecedorNome').value = fornNome;
    document.getElementById('fatValesFornecedorId').value = fornId;
    document.getElementById('fatValesValorTotal').value = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    document.getElementById('fatValesValorTotal').dataset.rawTotal = total;
    // Limpar containers de adicionais e descontos
    document.getElementById('fatValesAdditionalContainer').innerHTML = '';
    document.getElementById('fatValesDescontoContainer').innerHTML = '';
    document.getElementById('fatValesValorTotalFinal').value = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    const espSelect = document.getElementById('fatValesEspecieId');
    if (espSelect) {
        espSelect.innerHTML = config.especiesNota
            .filter(e => e.nome.toUpperCase() !== 'VALE')
            .map(e => `<option value="${e.id}">${e.nome}</option>`).join('');
    }

    const pgtoSelect = document.getElementById('fatValesFormaPgtoId');
    if (pgtoSelect) {
        pgtoSelect.innerHTML = config.tiposPgto
            .map(p => `<option value="${p.id}">${p.nome}</option>`).join('');
    }

    document.getElementById('fatValesNumeroNota').value = '';
    document.getElementById('fatValesDataEmissao').valueAsDate = new Date();
    document.getElementById('fatValesVencimento').valueAsDate = new Date();
    document.getElementById('fatValesParcelado').checked = false;
    document.getElementById('fatValesQtdParcelas').value = 1;
    toggleFatValesParcelado(document.getElementById('fatValesParcelado'));

    // Auto-preenchimento do Plano de Contas padrão do Fornecedor (ou em branco se não vinculado)
    const catSearch = document.getElementById('fatValesCategoriaSearch');
    const catId = document.getElementById('fatValesCategoriaId');
    if (catSearch && catId) {
        catSearch.value = '';
        catId.value = '';
        const planoId = forn?.plano_contas_id || forn?.categoria_id;
        if (planoId && config.categorias) {
            const cat = config.categorias.find(c => String(c.id) === String(planoId));
            if (cat) {
                const catLabel = (cat.codigo ? `${cat.codigo} - ` : '') + cat.nome;
                catSearch.value = catLabel;
                catId.value = cat.id;
            }
        }
    }

    document.getElementById('faturamentoValesModal').classList.add('active');

    setTimeout(() => {
        const el = document.getElementById('fatValesEspecieId');
        if (el) el.focus();
    }, 120);
};

window.atualizarValorTotalFinalFaturamento = () => {
    const rawTotal = parseFloat(document.getElementById('fatValesValorTotal').dataset.rawTotal) || 0;
    let totalAdicionais = 0;
    document.querySelectorAll('#fatValesAdditionalContainer .fat-add-val').forEach(inp => {
        totalAdicionais += parseFloat(inp.value) || 0;
    });
    let totalDescontos = 0;
    document.querySelectorAll('#fatValesDescontoContainer .fat-desc-val').forEach(inp => {
        totalDescontos += parseFloat(inp.value) || 0;
    });
    const totalFinal = rawTotal + totalAdicionais - totalDescontos;
    document.getElementById('fatValesValorTotalFinal').value = totalFinal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    if (document.getElementById('fatValesParcelado').checked) {
        window.gerarParcelasFaturamento();
    }
};

window.addFatValesAdditionalRow = () => {
    const container = document.getElementById('fatValesAdditionalContainer');
    const rowId = 'fat_add_' + Date.now() + Math.random().toString(36).slice(2, 6);
    const row = document.createElement('div');
    row.id = rowId;
    row.style.cssText = 'display: grid; grid-template-columns: 2fr 1fr auto; gap: 0.6rem; align-items: center; background: rgba(255,255,255,0.03); padding: 0.6rem 0.8rem; border-radius: 8px;';
    row.innerHTML = `
        <input type="text" class="compra-input fat-add-desc" placeholder="Ex: Frete, Seguro, Imposto..." style="padding: 0.4rem 0.7rem; font-size: 0.82rem;">
        <input type="number" step="0.01" min="0" class="compra-input fat-add-val" value="0.00" style="padding: 0.4rem 0.7rem; font-size: 0.82rem; text-align: right;" oninput="atualizarValorTotalFinalFaturamento()">
        <button type="button" style="background: none; border: none; color: #ef4444; cursor: pointer; padding: 0.2rem; display: flex; align-items: center;" onclick="document.getElementById('${rowId}').remove(); atualizarValorTotalFinalFaturamento();">
            <i data-lucide="x" style="width: 16px; height: 16px;"></i>
        </button>
    `;
    container.appendChild(row);
    if (window.lucide) lucide.createIcons();
};

window.addFatValesDescontoRow = () => {
    const container = document.getElementById('fatValesDescontoContainer');
    const rowId = 'fat_desc_' + Date.now() + Math.random().toString(36).slice(2, 6);
    const row = document.createElement('div');
    row.id = rowId;
    row.style.cssText = 'display: grid; grid-template-columns: 2fr 1fr auto; gap: 0.6rem; align-items: center; background: rgba(239,68,68,0.05); padding: 0.6rem 0.8rem; border-radius: 8px;';
    row.innerHTML = `
        <input type="text" class="compra-input fat-desc-desc" placeholder="Ex: Desconto Comercial, Abatimento..." style="padding: 0.4rem 0.7rem; font-size: 0.82rem;">
        <input type="number" step="0.01" min="0" class="compra-input fat-desc-val" value="0.00" style="padding: 0.4rem 0.7rem; font-size: 0.82rem; text-align: right; color: #ef4444;" oninput="atualizarValorTotalFinalFaturamento()">
        <button type="button" style="background: none; border: none; color: #ef4444; cursor: pointer; padding: 0.2rem; display: flex; align-items: center;" onclick="document.getElementById('${rowId}').remove(); atualizarValorTotalFinalFaturamento();">
            <i data-lucide="x" style="width: 16px; height: 16px;"></i>
        </button>
    `;
    container.appendChild(row);
    if (window.lucide) lucide.createIcons();
};

window.closeFaturamentoValesModal = () => {
    const modal = document.getElementById('faturamentoValesModal');
    if (modal) modal.classList.remove('active');
};

window.toggleFatValesParcelado = (el) => {
    const parcelado = el.checked;
    const qtdWrapper = document.getElementById('fatValesQtdParcWrapper');
    const prazoWrapper = document.getElementById('fatValesPrazoWrapper');
    const vencWrapper = document.getElementById('fatValesVencimentoWrapper');
    const section = document.getElementById('fatValesParcelasSection');

    if (parcelado) {
        if (qtdWrapper) { qtdWrapper.style.opacity = '1'; qtdWrapper.style.pointerEvents = 'auto'; }
        if (prazoWrapper) { prazoWrapper.style.opacity = '1'; prazoWrapper.style.pointerEvents = 'auto'; }
        if (vencWrapper) { vencWrapper.style.opacity = '0.5'; vencWrapper.style.pointerEvents = 'none'; }
        if (section) section.style.display = 'block';
        gerarParcelasFaturamento();
    } else {
        if (qtdWrapper) { qtdWrapper.style.opacity = '0.5'; qtdWrapper.style.pointerEvents = 'none'; }
        if (prazoWrapper) { prazoWrapper.style.opacity = '0.5'; prazoWrapper.style.pointerEvents = 'none'; }
        if (vencWrapper) { vencWrapper.style.opacity = '1'; vencWrapper.style.pointerEvents = 'auto'; }
        if (section) section.style.display = 'none';
    }
};

window.recalculateFatValesInstallmentDates = () => {
    const rows = document.querySelectorAll('#fatValesParcelasContainer > div');
    if (rows.length === 0) return;

    const firstDateInput = rows[0].querySelector('.fat-parc-date');
    if (!firstDateInput || !firstDateInput.value) return;

    const prazoDias = parseInt(document.getElementById('fatValesPrazoParcelas')?.value) || 30;
    const [year, month, day] = firstDateInput.value.split('-').map(Number);

    rows.forEach((row, idx) => {
        if (idx === 0) return; // Mantém a data definida na Parcela 1
        
        const nextDate = new Date(year, month - 1, day + (idx * prazoDias));
        const yyyy = nextDate.getFullYear();
        const mm = String(nextDate.getMonth() + 1).padStart(2, '0');
        const dd = String(nextDate.getDate()).padStart(2, '0');
        
        const dateInput = row.querySelector('.fat-parc-date');
        if (dateInput) {
            dateInput.value = `${yyyy}-${mm}-${dd}`;
        }
    });
};

function getFatValesTotalFinal() {
    const rawTotal = parseFloat(document.getElementById('fatValesValorTotal')?.dataset?.rawTotal) || 0;
    let custosAdicionais = 0;
    document.querySelectorAll('#fatValesAdditionalContainer .fat-add-val').forEach(inp => {
        custosAdicionais += parseFloat(inp.value) || 0;
    });
    let totalDescontos = 0;
    document.querySelectorAll('#fatValesDescontoContainer .fat-desc-val').forEach(inp => {
        totalDescontos += parseFloat(inp.value) || 0;
    });
    return Math.max(0, rawTotal + custosAdicionais - totalDescontos);
}

window.onFatValesInstallmentValueChange = (changedIndex) => {
    const inputs = Array.from(document.querySelectorAll('#fatValesParcelasContainer .fat-parc-val'));
    if (inputs.length <= 1) return;
    const vals = inputs.map(inp => parseFloat(inp.value) || 0);
    const updated = redistributeInstallmentValues(vals, changedIndex, getFatValesTotalFinal());
    for (let i = changedIndex + 1; i < inputs.length; i++) {
        inputs[i].value = updated[i].toFixed(2);
    }
};

window.gerarParcelasFaturamento = () => {
    const rawTotalFinal = getFatValesTotalFinal();
    const qtd = parseInt(document.getElementById('fatValesQtdParcelas').value) || 1;
    const prazoDias = parseInt(document.getElementById('fatValesPrazoParcelas')?.value) || 30;
    const container = document.getElementById('fatValesParcelasContainer');
    if (!container) return;

    container.innerHTML = '';
    const baseVal = Math.floor((rawTotalFinal / qtd) * 100) / 100;
    let diff = Math.round((rawTotalFinal - (baseVal * qtd)) * 100) / 100;

    const dataEmissaoVal = document.getElementById('fatValesDataEmissao')?.value;
    let year, month, day;
    if (dataEmissaoVal) {
        [year, month, day] = dataEmissaoVal.split('-').map(Number);
    } else {
        const now = new Date();
        year = now.getFullYear();
        month = now.getMonth() + 1;
        day = now.getDate();
    }

    for (let i = 1; i <= qtd; i++) {
        let val = baseVal;
        if (i === qtd) {
            val = Math.round((baseVal + diff) * 100) / 100;
        }

        const dueDate = new Date(year, month - 1, day + (i * prazoDias));
        const yyyy = dueDate.getFullYear();
        const mm = String(dueDate.getMonth() + 1).padStart(2, '0');
        const dd = String(dueDate.getDate()).padStart(2, '0');
        const dateStr = `${yyyy}-${mm}-${dd}`;

        const onDateChangeAttr = i === 1 ? 'onchange="recalculateFatValesInstallmentDates()"' : '';

        const row = document.createElement('div');
        row.style.display = 'grid';
        row.style.gridTemplateColumns = '0.5fr 1fr 1fr';
        row.style.gap = '0.5rem';
        row.style.alignItems = 'center';
        row.innerHTML = `
            <span style="font-size:0.75rem; font-weight:700; color:var(--text-muted);">#${i}</span>
            <input type="date" class="compra-input fat-parc-date" value="${dateStr}" ${onDateChangeAttr} style="padding:0.4rem 0.6rem; font-size:0.8rem;">
            <input type="number" step="0.01" class="compra-input fat-parc-val" value="${val.toFixed(2)}" oninput="window.onFatValesInstallmentValueChange(${i - 1})" onchange="window.onFatValesInstallmentValueChange(${i - 1})" style="padding:0.4rem 0.6rem; font-size:0.8rem;">
        `;
        container.appendChild(row);
    }
};

window.handleConfirmarFaturamentoVales = async (e) => {
    e.preventDefault();

    const client = window.authClient || supabaseClient;
    if (!client) {
        alert('Cliente Supabase não inicializado.');
        return;
    }

    const submitBtn = e.target.querySelector('button[type="submit"]');
    const originalBtnText = submitBtn ? submitBtn.innerHTML : 'Confirmar Fechamento';
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Processando...';
    }

    try {
        const fornecedorId = document.getElementById('fatValesFornecedorId').value;
        const valorTotalConsolidado = parseFloat(document.getElementById('fatValesValorTotal').dataset.rawTotal) || 0;
        
        // Coletar todas as linhas de custos adicionais do container
        const adicionaisRows = [];
        document.querySelectorAll('#fatValesAdditionalContainer > div').forEach(row => {
            const desc = row.querySelector('.fat-add-desc')?.value?.trim() || 'Custo Adicional';
            const val = parseFloat(row.querySelector('.fat-add-val')?.value) || 0;
            if (val > 0) adicionaisRows.push({ descricao: desc, valor: val });
        });
        const totalAdicionais = adicionaisRows.reduce((s, a) => s + a.valor, 0);

        // Coletar todas as linhas de descontos do container
        const descontosRows = [];
        document.querySelectorAll('#fatValesDescontoContainer > div').forEach(row => {
            const desc = row.querySelector('.fat-desc-desc')?.value?.trim() || 'Desconto';
            const val = parseFloat(row.querySelector('.fat-desc-val')?.value) || 0;
            if (val > 0) descontosRows.push({ descricao: desc, valor: val });
        });
        const totalDescontos = descontosRows.reduce((s, d) => s + d.valor, 0);

        const valorTotalFinal = valorTotalConsolidado + totalAdicionais - totalDescontos;

        const especieId = document.getElementById('fatValesEspecieId').value;
        const numeroNota = document.getElementById('fatValesNumeroNota').value;
        const categoriaId = document.getElementById('fatValesCategoriaId')?.value || null;
        const dataEmissao = document.getElementById('fatValesDataEmissao').value;
        const formaPgtoId = document.getElementById('fatValesFormaPgtoId').value;
        const parcelado = document.getElementById('fatValesParcelado').checked;
        const qtdParcelas = parseInt(document.getElementById('fatValesQtdParcelas').value) || 1;
        const observacoes = document.getElementById('fatValesObservacoes').value;

        let dataVencimento = null;
        if (!parcelado) {
            dataVencimento = document.getElementById('fatValesVencimento').value;
        }

        // 1. Inserir a Nota Fiscal de Fechamento Consolidada
        const adicionaisDesc = adicionaisRows.length > 0
            ? ` Adicionais: ${adicionaisRows.map(a => a.descricao + ' R$' + a.valor.toFixed(2)).join(', ')}.` : '';
        const descontosDesc = descontosRows.length > 0
            ? ` Descontos: ${descontosRows.map(d => d.descricao + ' -R$' + d.valor.toFixed(2)).join(', ')}.` : '';
        const uniqueId = 'NC-FAT-' + Date.now().toString().slice(-6);
        const payloadFat = {
            id: uniqueId,
            data_emissao: dataEmissao,
            numero_nota: numeroNota,
            especie_id: especieId,
            categoria_id: categoriaId,
            fornecedor_id: fornecedorId,
            forma_pagamento_id: formaPgtoId,
            data_vencimento: dataVencimento || null,
            valor_total: valorTotalFinal,
            financeiro_parcelado: parcelado,
            qtd_parcelas: qtdParcelas,
            observacoes: (observacoes ? observacoes + ' | ' : '') + `[CONSOLIDADO FECHAMENTO VALES]${adicionaisDesc}${descontosDesc}`,
            consolidado_vales: true,
            integrado_financeiro: false,
            usuario_registro: getCurrentUserDisplayName()
        };

        const { error: insertErr } = await client.from('compras').insert([payloadFat]);
        if (insertErr) throw insertErr;

        // 2. Inserir itens da NF consolidada (apenas descritivo de fechamento)
        const itemPayload = {
            compra_id: uniqueId,
            tipo: 'servico',
            produto: `FECHAMENTO CONSOLIDADO DE VALES (NF #${numeroNota})`,
            quantidade: 1,
            valor_unitario: valorTotalConsolidado,
            estoque: false
        };
        const { error: itemErr } = await client.from('compra_itens').insert([itemPayload]);
        if (itemErr) throw itemErr;

        // 2.5 Inserir cada custo adicional individualmente em compra_adicionais
        if (adicionaisRows.length > 0) {
            const addsPayload = adicionaisRows.map(a => ({
                compra_id: uniqueId,
                descricao: a.descricao,
                valor: a.valor
            }));
            const { error: addErr } = await client.from('compra_adicionais').insert(addsPayload);
            if (addErr) throw addErr;
        }

        // 2.6 Inserir cada desconto individualmente em compra_adicionais (valor negativo)
        if (descontosRows.length > 0) {
            const descsPayload = descontosRows.map(d => ({
                compra_id: uniqueId,
                descricao: `[DESCONTO] ${d.descricao}`,
                valor: -Math.abs(d.valor)
            }));
            const { error: descErr } = await client.from('compra_adicionais').insert(descsPayload);
            if (descErr) throw descErr;
        }

        // 3. Atualizar os vales originais com o parent_faturamento_id
        const valesIdsArray = Array.from(valesSelecionados);
        const { error: updateErr } = await client
            .from('compras')
            .update({ parent_faturamento_id: uniqueId })
            .in('id', valesIdsArray);
        if (updateErr) throw updateErr;

        // 4. Se for parcelado, inserir parcelas
        if (parcelado) {
            const rowsParc = document.querySelectorAll('#fatValesParcelasContainer > div');
            const parcsPayload = [];
            rowsParc.forEach((row, idx) => {
                const dt = row.querySelector('.fat-parc-date').value;
                const val = parseFloat(row.querySelector('.fat-parc-val').value) || 0;
                parcsPayload.push({
                    compra_id: uniqueId,
                    numero_parcela: idx + 1,
                    data_vencimento: dt,
                    valor: val
                });
            });
            
            const { error: parcErr } = await client.from('compra_parcelas').insert(parcsPayload);
            if (parcErr) throw parcErr;
        }

        alert('Faturamento de vales concluído com sucesso!');
        valesSelecionados.clear();
        closeFaturamentoValesModal();

        // Recarrega compras e atualiza dashboards
        await loadCompras();
        renderCompras();
        updateDashboard();
        
        // Vai para a aba normal de compras para o usuário ver a nota fiscal
        switchTab('compras');
    } catch (err) {
        console.error('Erro ao faturar vales:', err);
        alert('Erro ao realizar faturamento: ' + err.message);
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalBtnText;
        }
    }
};

window.handleMarcarValesComoFaturados = async () => {
    if (typeof canDo === 'function' && !canDo('compras_vales', 'edit')) {
        alert('Você não possui permissão para alterar vales.');
        return;
    }
    if (valesSelecionados.size === 0) return;

    const confirmacao = confirm(`Deseja realmente marcar os ${valesSelecionados.size} vales selecionados como faturados (sem gerar uma nova Nota Fiscal)?\nEsta ação serve para conciliar e arquivar vales de meses anteriores.`);
    if (!confirmacao) return;

    const client = window.authClient || supabaseClient;
    if (!client) return;

    const btnMarcar = document.getElementById('btnMarcarFaturado');
    if (!btnMarcar) return;
    const origText = btnMarcar.innerHTML;
    btnMarcar.disabled = true;
    btnMarcar.innerHTML = 'Processando...';

    try {
        const firstId = Array.from(valesSelecionados)[0];
        const firstVale = compras.find(x => x.id === firstId);
        if (!firstVale) return;
        const supplierId = firstVale.fornecedorId;
        const dummyId = `MANUAL-${supplierId}`;

        // Garantir que a nota dummy MANUAL para o fornecedor específico existe no banco
        const { data: dummyTest } = await client
            .from('compras')
            .select('id')
            .eq('id', dummyId)
            .maybeSingle();

        if (!dummyTest) {
            const defaultEsp = config.especiesNota?.[0]?.id || null;
            await client.from('compras').insert([{
                id: dummyId,
                numero_nota: 'MANUAL',
                valor_total: 0,
                consolidado_vales: true,
                especie_id: defaultEsp,
                fornecedor_id: supplierId,
                observacoes: 'Registro para fechamentos manuais ou legados.',
                usuario_registro: getCurrentUserDisplayName()
            }]);
        }

        const valesIdsArray = Array.from(valesSelecionados);
        const { error } = await client
            .from('compras')
            .update({ parent_faturamento_id: dummyId })
            .in('id', valesIdsArray);

        if (error) throw error;

        alert('Vales arquivados com sucesso!');
        valesSelecionados.clear();

        // Recarrega e renderiza
        await loadCompras();
        renderVales();
    } catch (err) {
        console.error('Erro ao arquivar vales:', err);
        alert('Erro ao arquivar: ' + err.message);
    } finally {
        btnMarcar.disabled = false;
        btnMarcar.innerHTML = origText;
    }
};

// --- KM Formatting Helper & Listener ---
window.formatKM = function(val) {
    if (val === undefined || val === null || val === '') return '';
    const clean = val.toString().replace(/\D/g, '');
    if (!clean) return '';
    return parseInt(clean, 10).toLocaleString('pt-BR');
};

document.addEventListener('input', (e) => {
    const target = e.target;
    if (target && target.tagName === 'INPUT') {
        if (target.classList.contains('maint-km') || target.classList.contains('maint-intervalo-km')) {
            let value = target.value;
            let clean = value.replace(/\D/g, '');
            if (!clean) {
                target.value = '';
                return;
            }
            
            let formatted = parseInt(clean, 10).toLocaleString('pt-BR');
            
            let cursorPosition = target.selectionStart;
            let beforeCursorOnlyDigits = value.substring(0, cursorPosition).replace(/\D/g, '').length;
            
            target.value = formatted;
            
            let newCursorPosition = 0;
            let digitsFound = 0;
            for (let i = 0; i < formatted.length; i++) {
                if (/\d/.test(formatted[i])) {
                    digitsFound++;
                }
                newCursorPosition = i + 1;
                if (digitsFound === beforeCursorOnlyDigits) {
                    break;
                }
            }
            target.setSelectionRange(newCursorPosition, newCursorPosition);
        }
    }
});

// --- Fechar resultados do Autocomplete ao clicar ou mudar o foco para fora ---
document.addEventListener('click', (e) => {
    document.querySelectorAll('.autocomplete-wrapper').forEach(wrapper => {
        const resultsDiv = wrapper.querySelector('.autocomplete-results');
        const input = wrapper.querySelector('input[type="text"]');
        if (resultsDiv && input) {
            if (!input.contains(e.target) && !resultsDiv.contains(e.target)) {
                resultsDiv.style.display = 'none';
            }
        }
    });
});

document.addEventListener('focusin', (e) => {
    document.querySelectorAll('.autocomplete-wrapper').forEach(wrapper => {
        const resultsDiv = wrapper.querySelector('.autocomplete-results');
        const input = wrapper.querySelector('input[type="text"]');
        if (resultsDiv && input) {
            if (e.target !== input && !resultsDiv.contains(e.target)) {
                resultsDiv.style.display = 'none';
            }
        }
    });
});

// ============================================================================
// RECURSO ADMINISTRATIVO: SUBSTITUIÇÃO DE PRODUTO VINCULADO AO ESTOQUE NA NOTA
// ============================================================================
let currentSubstContext = null;

window.openSubstituirProdutoModal = async function(compraId, itemIndex) {
    try {
        if (!compraId) return;
        const c = compras.find(x => String(x.id) === String(compraId));
        if (!c) {
            alert('Nota de compra não localizada.');
            return;
        }

        if (c.integradoFinanceiro === true || c.integrado_financeiro === true) {
            alert('⚠️ Esta nota fiscal já está integrada ao setor Financeiro e não pode ser alterada.\n\nPara substituir itens ou realizar modificações, o lançamento deve ser excluído no setor Financeiro para que a nota retorne.');
            return;
        }

        const items = c.items || c.itens || [];
        const it = items[itemIndex];
        if (!it) {
            alert('Item da compra não localizado.');
            return;
        }

        if (typeof window.showLoader === 'function') window.showLoader();

        // 1. Obter dados frescos do produto atual no banco de dados
        let prodOrigemDb = null;
        if (supabaseClient && it.produtoId) {
            const { data, error } = await supabaseClient.from('estoque').select('*').eq('id', it.produtoId).single();
            if (!error && data) prodOrigemDb = data;
        }
        if (!prodOrigemDb) {
            prodOrigemDb = inventoryProducts.find(p => p.id == it.produtoId) || {
                id: it.produtoId,
                nome: it.produto,
                marca: it.marca || '',
                ref: '',
                unidade: 'UN',
                estoque_atual: 0
            };
        }

        // 2. Preencher dados no modal
        const numNota = c.numeroNota || c.numero_nota || 'S/N';
        const numBadge = document.getElementById('substNumNotaBadge');
        if (numBadge) numBadge.innerText = `#${numNota}`;

        document.getElementById('substProdOrigemNome').innerText = prodOrigemDb.nome || it.produto;
        document.getElementById('substProdOrigemMeta').innerText = `${prodOrigemDb.marca || 'SEM MARCA'} | SKU/Ref: ${prodOrigemDb.ref || '---'} | Unidade: ${prodOrigemDb.unidade || 'UN'}`;
        
        const qtdNota = parseFloat(it.quantidade) || 0;
        const saldoA = parseFloat(prodOrigemDb.estoque_atual) || 0;
        const novoSaldoA = saldoA - qtdNota;

        document.getElementById('substProdOrigemQtd').innerText = `${qtdNota} ${prodOrigemDb.unidade || ''}`;
        document.getElementById('substProdOrigemSaldoAtual').innerText = `${saldoA} ${prodOrigemDb.unidade || ''}`;
        
        const elNovoSaldoA = document.getElementById('substProdOrigemNovoSaldo');
        elNovoSaldoA.innerText = `${novoSaldoA.toFixed(2).replace(/\.00$/, '')} ${prodOrigemDb.unidade || ''}`;
        elNovoSaldoA.style.color = novoSaldoA < 0 ? '#dc2626' : '#b91c1c';

        // Alerta de Saldo Negativo
        const alertaSaldoNeg = document.getElementById('substAlertaSaldoNegativo');
        if (novoSaldoA < 0) {
            alertaSaldoNeg.style.display = 'block';
            document.getElementById('substAlertaSaldoVal').innerText = `${novoSaldoA.toFixed(2).replace(/\.00$/, '')} ${prodOrigemDb.unidade || ''}`;
        } else {
            alertaSaldoNeg.style.display = 'none';
        }

        // 3. Resetar campos do novo produto
        document.getElementById('substInputBuscaNovoProd').value = '';
        document.getElementById('substNovoProdId').value = '';
        document.getElementById('substCardDestinoInfo').style.display = 'none';
        const btnConfirm = document.getElementById('btnConfirmarSubstProd');
        if (btnConfirm) btnConfirm.disabled = true;

        // Salvar contexto
        currentSubstContext = {
            compraId,
            itemIndex,
            compra: c,
            item: it,
            prodOrigem: prodOrigemDb,
            qtdNota,
            novoSaldoA,
            prodDestino: null
        };

        // Abrir modal
        const modal = document.getElementById('modalSubstituirProdutoEstoque');
        if (modal) modal.classList.add('active');

        if (window.lucide) lucide.createIcons();

        setTimeout(() => {
            document.getElementById('substInputBuscaNovoProd')?.focus();
        }, 120);

    } catch (err) {
        console.error("Erro ao abrir modal de substituição:", err);
        alert("Ocorreu um erro ao carregar os dados para substituição: " + err.message);
    } finally {
        if (typeof window.hideLoader === 'function') window.hideLoader();
    }
};

window.closeSubstituirProdutoModal = function() {
    const modal = document.getElementById('modalSubstituirProdutoEstoque');
    if (modal) modal.classList.remove('active');
    currentSubstContext = null;
};

window.handleSubstNovoProdSearch = function(el) {
    const query = el.value.toLowerCase().trim();
    const resultsDiv = document.getElementById('substAutocompleteResults');
    if (!resultsDiv) return;

    if (query.length === 0) {
        resultsDiv.innerHTML = '';
        resultsDiv.style.display = 'none';
        return;
    }

    const origemId = currentSubstContext?.prodOrigem?.id;
    const matches = inventoryProducts.filter(p => {
        if (origemId && String(p.id) === String(origemId)) return false; // Não exibir o mesmo produto
        return p.nome.toLowerCase().includes(query) || 
            (p.ref && p.ref.toLowerCase().includes(query)) ||
            (p.marca && p.marca.toLowerCase().includes(query)) ||
            (p.codigo_barras && p.codigo_barras.toLowerCase().includes(query)) ||
            (p.codigo_interno && p.codigo_interno.toLowerCase().includes(query));
    }).slice(0, 10);

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem; padding:0.8rem;">Nenhum outro produto encontrado...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(p => `
            <div class="autocomplete-item" onclick="selectSubstNovoProd('${p.id}')" style="padding:0.6rem 0.9rem; border-bottom:1px solid #f1f5f9; cursor:pointer;">
                <div style="font-weight:700; color:#0f172a; font-size:0.85rem;">${p.nome}</div>
                <div style="font-size:0.72rem; color:#64748b;">${p.marca || 'SEM MARCA'} | SKU: ${p.ref || '---'} | Saldo Atual: <strong>${p.estoque_atual} ${p.unidade || ''}</strong></div>
            </div>
        `).join('');
    }
    resultsDiv.style.display = 'block';
};

window.selectSubstNovoProd = async function(prodId) {
    try {
        const resultsDiv = document.getElementById('substAutocompleteResults');
        if (resultsDiv) {
            resultsDiv.innerHTML = '';
            resultsDiv.style.display = 'none';
        }

        let p = inventoryProducts.find(x => String(x.id) === String(prodId));
        if (supabaseClient) {
            const { data } = await supabaseClient.from('estoque').select('*').eq('id', prodId).single();
            if (data) p = data;
        }
        if (!p) return;

        if (currentSubstContext) {
            currentSubstContext.prodDestino = p;
        }

        const inputSearch = document.getElementById('substInputBuscaNovoProd');
        if (inputSearch) inputSearch.value = `${p.nome} (${p.marca || 'SEM MARCA'})`;

        const hiddenId = document.getElementById('substNovoProdId');
        if (hiddenId) hiddenId.value = p.id;

        const cardDestino = document.getElementById('substCardDestinoInfo');
        if (cardDestino) {
            document.getElementById('substProdDestinoNome').innerText = p.nome;
            document.getElementById('substProdDestinoMeta').innerText = `${p.marca || 'SEM MARCA'} | SKU/Ref: ${p.ref || '---'} | Unidade: ${p.unidade || 'UN'}`;
            
            const qtd = currentSubstContext?.qtdNota || 0;
            const saldoB = parseFloat(p.estoque_atual) || 0;
            const novoSaldoB = saldoB + qtd;

            document.getElementById('substProdDestinoQtd').innerText = `+${qtd} ${p.unidade || ''}`;
            document.getElementById('substProdDestinoSaldoAtual').innerText = `${saldoB} ${p.unidade || ''}`;
            document.getElementById('substProdDestinoNovoSaldo').innerText = `${novoSaldoB.toFixed(2).replace(/\.00$/, '')} ${p.unidade || ''}`;
            
            cardDestino.style.display = 'block';
        }

        const btnConfirm = document.getElementById('btnConfirmarSubstProd');
        if (btnConfirm) btnConfirm.disabled = false;

        if (window.lucide) lucide.createIcons();

    } catch (err) {
        console.error("Erro ao selecionar novo produto:", err);
    }
};

window.iniciarConfirmacaoSubstituicao = function() {
    if (!currentSubstContext || !currentSubstContext.prodDestino) {
        alert('Selecione o novo produto correto antes de prosseguir.');
        return;
    }

    const nomeOrigem = currentSubstContext.prodOrigem.nome;
    const nomeDestino = currentSubstContext.prodDestino.nome;
    const numNota = currentSubstContext.compra.numeroNota || currentSubstContext.compra.numero_nota || 'S/N';

    window.openPinModal(async () => {
        await window.executarSubstituicaoProdutoEstoque();
    }, {
        title: 'Autorização de Substituição',
        msg: `Insira o código de segurança para confirmar a substituição na Nota #${numNota} de "${nomeOrigem}" para "${nomeDestino}":`,
        btnText: 'AUTORIZAR SUBSTITUIÇÃO'
    });
};

window.executarSubstituicaoProdutoEstoque = async function() {
    if (!currentSubstContext || !currentSubstContext.prodDestino) return;
    
    if (!supabaseClient) {
        alert('Conexão com o banco de dados não disponível.');
        return;
    }

    try {
        if (typeof window.showLoader === 'function') window.showLoader();

        const ctx = currentSubstContext;
        const compra = ctx.compra;
        const item = ctx.item;
        const prodA = ctx.prodOrigem;
        const prodB = ctx.prodDestino;
        const qtd = parseFloat(ctx.qtdNota) || 0;
        const valUnit = parseFloat(item.valorUnitario || item.valor_unitario || 0);

        const numNota = compra.numeroNota || compra.numero_nota || 'S/N';
        const fornObj = config.fornecedores.find(f => f.id == compra.fornecedorId) || {};
        const fornNome = fornObj.nome || 'Fornecedor';
        const activeUser = (window.currentUserAccess?.nome_completo || window.currentUserAccess?.nome || window.currentUser?.email || localStorage.getItem('user_email') || 'ADMINISTRADOR').toUpperCase();

        // 1. Obter saldos em tempo real do banco
        const { data: dbA, error: errFetchA } = await supabaseClient.from('estoque').select('*').eq('id', prodA.id).single();
        if (errFetchA) throw new Error("Erro ao consultar produto de origem: " + errFetchA.message);

        const { data: dbB, error: errFetchB } = await supabaseClient.from('estoque').select('*').eq('id', prodB.id).single();
        if (errFetchB) throw new Error("Erro ao consultar produto de destino: " + errFetchB.message);

        const saldoFinalA = (parseFloat(dbA.estoque_atual) || 0) - qtd;
        const saldoFinalB = (parseFloat(dbB.estoque_atual) || 0) + qtd;

        console.log(`🔄 Substituição Estoque: Estornando ${qtd} de "${dbA.nome}" (Saldo ${dbA.estoque_atual} -> ${saldoFinalA}) e creditando em "${dbB.nome}" (Saldo ${dbB.estoque_atual} -> ${saldoFinalB})`);

        // 2. Registrar Movimentação de ESTORNO no Produto A
        const motivoEstorno = `ESTORNO (SUBSTITUIÇÃO NOTA #${numNota}): Transferido para ${dbB.nome}`;
        const { error: errEstorno } = await supabaseClient.from('estoque_movimentacoes').insert([{
            item_id: dbA.id,
            tipo: 'ESTORNO',
            quantidade: qtd,
            motivo: motivoEstorno,
            responsavel: activeUser,
            valor_unitario: valUnit,
            data: new Date().toISOString(),
            empresa_id: window.currentEmpresaId || null
        }]);
        if (errEstorno) throw new Error("Erro ao registrar estorno no estoque: " + errEstorno.message);

        // 3. Atualizar saldo do Produto A
        const { error: errUpA } = await supabaseClient.from('estoque').update({
            estoque_atual: saldoFinalA
        }).eq('id', dbA.id);
        if (errUpA) throw new Error("Erro ao atualizar saldo do produto de origem: " + errUpA.message);

        // 4. Registrar Movimentação de ENTRADA no Produto B
        const motivoEntrada = `COMPRA (CORREÇÃO DE VÍNCULO): Nota #${numNota} | ${fornNome}`;
        const { error: errEntrada } = await supabaseClient.from('estoque_movimentacoes').insert([{
            item_id: dbB.id,
            tipo: 'ENTRADA',
            quantidade: qtd,
            motivo: motivoEntrada,
            responsavel: activeUser,
            valor_unitario: valUnit,
            data: new Date().toISOString(),
            empresa_id: window.currentEmpresaId || null
        }]);
        if (errEntrada) throw new Error("Erro ao registrar entrada no produto de destino: " + errEntrada.message);

        // 5. Atualizar saldo e custo do Produto B
        const { error: errUpB } = await supabaseClient.from('estoque').update({
            estoque_atual: saldoFinalB,
            valor_custo: valUnit
        }).eq('id', dbB.id);
        if (errUpB) throw new Error("Erro ao atualizar saldo do produto correto: " + errUpB.message);

        // 6. Atualizar o item na tabela compra_itens
        let updateQuery = supabaseClient.from('compra_itens').update({
            produto_id: dbB.id,
            produto: dbB.nome,
            marca: dbB.marca || ''
        });
        if (item.id) {
            updateQuery = updateQuery.eq('id', item.id);
        } else {
            updateQuery = updateQuery.eq('compra_id', compra.id).eq('produto_id', dbA.id);
        }
        const { error: errItemUp } = await updateQuery;
        if (errItemUp) console.warn("Aviso ao atualizar compra_itens:", errItemUp);

        // 7. Atualizar dados em memória local
        item.produtoId = dbB.id;
        item.produto = dbB.nome;
        item.marca = dbB.marca || '';

        const idxInvA = inventoryProducts.findIndex(p => String(p.id) === String(dbA.id));
        if (idxInvA !== -1) inventoryProducts[idxInvA].estoque_atual = saldoFinalA;

        const idxInvB = inventoryProducts.findIndex(p => String(p.id) === String(dbB.id));
        if (idxInvB !== -1) {
            inventoryProducts[idxInvB].estoque_atual = saldoFinalB;
            inventoryProducts[idxInvB].valor_custo = valUnit;
        }

        // 8. Log de Auditoria
        if (typeof window.registrarLog === 'function') {
            window.registrarLog('compras', 'ALTERAÇÃO', `DETALHE: Substituiu produto na Nota #${numNota}: De "${dbA.nome}" (Estorno: ${qtd} un, Saldo final: ${saldoFinalA}) Para "${dbB.nome}" (Entrada: ${qtd} un, Saldo final: ${saldoFinalB})`);
        }

        // 9. Atualizar interface (modal de edição ou visualização)
        const rowEl = document.querySelector(`.item-row[data-item-index="${ctx.itemIndex}"]`);
        if (rowEl) {
            const searchInput = rowEl.querySelector('.item-produto-search');
            if (searchInput) searchInput.value = `${dbB.nome} (${dbB.marca || ''})`;
            const hiddenId = rowEl.querySelector('.item-produto');
            if (hiddenId) hiddenId.value = dbB.id;
        }

        // Se a modal de visualização estiver aberta, re-renderizar
        const viewModal = document.getElementById('viewCompraModal');
        if (viewModal && viewModal.classList.contains('active')) {
            window.openViewModal(compra.id);
        }

        // Re-renderizar lista geral de compras
        if (typeof renderCompras === 'function') renderCompras();
        if (typeof updateDashboard === 'function') updateDashboard();

        // 10. Fechar modal de substituição e notificar
        window.closeSubstituirProdutoModal();

        alert(`✅ PRODUTO SUBSTITUÍDO COM SUCESSO!\n\n` +
              `• ${dbA.nome}:\n  Estornado: -${qtd} ${dbA.unidade || ''} (Novo Saldo: ${saldoFinalA})\n\n` +
              `• ${dbB.nome}:\n  Creditado: +${qtd} ${dbB.unidade || ''} (Novo Saldo: ${saldoFinalB})\n\n` +
              `O vínculo na Nota Fiscal #${numNota} e o histórico de movimentações foram atualizados com segurança.`);

    } catch (err) {
        console.error("Erro crítico ao executar substituição de produto:", err);
        alert("Ocorreu um erro ao processar a substituição: " + err.message);
    } finally {
        if (typeof window.hideLoader === 'function') window.hideLoader();
    }
};

// ============================================================
// 📜 HISTÓRICO COMPLETO DA NOTA (Linha do Tempo Vertical)
// ============================================================

window.closeCompraHistoryModal = () => {
    const modal = document.getElementById('compraHistoryModal');
    if (modal) modal.classList.remove('active');
};

window.showCompraHistory = async (compraId) => {
    const client = window.authClient || supabaseClient;
    let c = compras.find(item => String(item.id) === String(compraId)) || null;

    if (!c && client) {
        try {
            const { data: dbComp } = await client.from('compras').select('*').eq('id', compraId).maybeSingle();
            if (dbComp) {
                const { data: itensRes } = await client.from('compra_itens').select('*').eq('compra_id', compraId);
                c = {
                    ...dbComp,
                    data: toStandardYYYYMMDD(dbComp.data_emissao),
                    numeroNota: dbComp.numero_nota,
                    especieId: dbComp.especie_id,
                    fornecedorId: dbComp.fornecedor_id,
                    formaPgtoId: dbComp.forma_pagamento_id,
                    categoriaId: dbComp.categoria_id,
                    vencimento: toStandardYYYYMMDD(dbComp.data_vencimento),
                    valorTotal: parseFloat(dbComp.valor_total || 0),
                    integradoFinanceiro: dbComp.integrado_financeiro,
                    items: itensRes || []
                };
            }
        } catch (e) {
            console.warn('[showCompraHistory] Falha ao buscar compra no Supabase:', e);
        }
    }

    if (!c) {
        alert('Nota fiscal não encontrada.');
        return;
    }

    const fmtBRL = (v) => (parseFloat(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const parseSafeDate = (val) => {
        if (!val) return null;
        if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
        const s = String(val).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s + 'T12:00:00');
        const d = new Date(s);
        return isNaN(d.getTime()) ? null : d;
    };

    const numNota = String(c.numeroNota || c.numero_nota || '').trim() || 'S/N';
    const fornObj = (config.fornecedores || []).find(f => String(f.id) === String(c.fornecedorId || c.fornecedor_id));
    const fornNome = fornObj ? fornObj.nome : (c.fornecedor_nome || 'Fornecedor não informado');
    const espObj = (config.especiesNota || []).find(e => String(e.id) === String(c.especieId || c.especie_id));
    const espNome = espObj ? espObj.nome : 'NOTA FISCAL';
    const pgtoObj = (config.tiposPgto || []).find(p => String(p.id) === String(c.formaPgtoId || c.forma_pagamento_id));
    const pgtoNome = pgtoObj ? pgtoObj.nome : '—';
    const itemsList = c.items || c.itens || [];
    const valorTotal = parseFloat(c.valorTotal ?? c.valor_total ?? 0);

    const isIntegrada = c.integradoFinanceiro === true || c.integrado_financeiro === true;
    const isBaixadoDireto = c.baixadoSemIntegrar === true || c.baixado_sem_integrar === true;
    const obsRaw = String(c.observacoes || '');
    const isRetorno = c.retornoIntegracao === true || c.retorno_integracao === true || obsRaw.includes('[RETORNO FINANCEIRO:');

    // 1. Preencher Header Card
    const refEl = document.getElementById('compraHistRefCode');
    const espEl = document.getElementById('compraHistEspecieBadge');
    const descEl = document.getElementById('compraHistDesc');
    const fornEl = document.getElementById('compraHistFornecedor');
    const valEl = document.getElementById('compraHistValor');
    const statusEl = document.getElementById('compraHistStatusBadge');

    if (refEl) refEl.innerText = numNota !== 'S/N' ? `NF ${numNota}` : `Cód: ${String(c.id).substring(0, 10)}`;
    if (espEl) espEl.innerText = espNome.toUpperCase();
    if (descEl) {
        const resumoItens = itemsList.length > 0
            ? itemsList.slice(0, 2).map(it => it.produto || it.descricao || 'Item').join(', ') + (itemsList.length > 2 ? ` (+${itemsList.length - 2})` : '')
            : 'Nota Fiscal / Despesa';
        descEl.innerText = resumoItens;
    }
    if (fornEl) fornEl.innerText = fornNome;
    if (valEl) valEl.innerText = fmtBRL(valorTotal);

    if (statusEl) {
        if (isIntegrada && isBaixadoDireto) {
            statusEl.innerText = 'BAIXADA';
            statusEl.style.background = 'rgba(59, 130, 246, 0.15)';
            statusEl.style.color = '#3b82f6';
        } else if (isIntegrada) {
            statusEl.innerText = 'INTEGRADA';
            statusEl.style.background = 'rgba(16, 185, 129, 0.15)';
            statusEl.style.color = '#059669';
        } else if (isRetorno) {
            statusEl.innerText = 'RETORNOU';
            statusEl.style.background = 'rgba(239, 68, 68, 0.15)';
            statusEl.style.color = '#dc2626';
        } else {
            statusEl.innerText = 'PENDENTE';
            statusEl.style.background = 'rgba(245, 158, 11, 0.15)';
            statusEl.style.color = '#d97706';
        }
    }

    const container = document.getElementById('compraHistTimelineContainer');
    if (container) {
        container.innerHTML = `<div style="text-align:center; padding:2.5rem 1rem; color:#64748b;"><i data-lucide="loader-2" class="spin-animation" style="width:26px; height:26px; vertical-align:middle; margin-bottom:8px; color:#10b981;"></i><br>Carregando histórico e montando a linha do tempo...</div>`;
    }
    if (window.lucide) lucide.createIcons();

    const modal = document.getElementById('compraHistoryModal');
    if (modal) modal.classList.add('active');

    try {
        let comprasLogs = [];
        let linkedLancamentos = [];
        let finLogs = [];

        if (client) {
            const orCompras = [`descricao.ilike.%${c.id}%`];
            if (numNota && numNota !== 'S/N') {
                const nfClean = numNota.replace(/[%,*]/g, '');
                orCompras.push(`descricao.ilike.%[NF: ${nfClean}]%`);
                orCompras.push(`descricao.ilike.%Nota #${nfClean}%`);
                orCompras.push(`descricao.ilike.%Nota Fiscal Nº ${nfClean}%`);
            }

            const [resLogsCompras, resLancs] = await Promise.all([
                client.from('logs_atividade').select('*').eq('modulo', 'compras').or(orCompras.join(',')).order('data_hora', { ascending: false }),
                client.from('fin_lancamentos').select('*').eq('compra_id', String(c.id)).order('data_vencimento', { ascending: true })
            ]);

            const rawComprasLogs = resLogsCompras.data || [];
            const idStr = String(c.id);
            const nfLower = numNota.toLowerCase();
            const fornLower = fornNome.toLowerCase();

            comprasLogs = rawComprasLogs.filter(log => {
                const d = log.descricao || '';
                const dLower = d.toLowerCase();
                if (d.includes(idStr)) return true;
                if (numNota && numNota !== 'S/N') {
                    const hasExplicitNf = dLower.includes(`[nf: ${nfLower}]`) || dLower.includes(`nota #${nfLower}`) || dLower.includes(`nota fiscal nº ${nfLower}`);
                    if (hasExplicitNf && (fornLower.length < 3 || dLower.includes(fornLower))) return true;
                }
                return false;
            });

            linkedLancamentos = resLancs.data || [];

            if (linkedLancamentos.length > 0) {
                const orFin = [];
                linkedLancamentos.forEach(l => {
                    orFin.push(`descricao.ilike.%${l.id}%`);
                    if (l.codigo_sequencial) orFin.push(`descricao.ilike.%${l.codigo_sequencial}%`);
                });
                const { data: rawFinLogs } = await client
                    .from('logs_atividade')
                    .select('*')
                    .eq('modulo', 'financeiro')
                    .or(orFin.join(','))
                    .order('data_hora', { ascending: false });

                const lancIds = linkedLancamentos.map(l => String(l.id));
                const codSeqs = linkedLancamentos.map(l => l.codigo_sequencial).filter(Boolean);
                finLogs = (rawFinLogs || []).filter(log => {
                    const d = log.descricao || '';
                    return lancIds.some(lid => d.includes(lid)) || codSeqs.some(cs => d.includes(cs));
                });
            }
        }

        const historyItems = [];

        // 2. BLOCO INICIAL: Lançamento da Nota em Compras
        const inclusaoLog = comprasLogs.find(log => {
            const act = (log.acao || '').toUpperCase();
            const dUpper = (log.descricao || '').toUpperCase();
            return act === 'INCLUSÃO' || act === 'INCLUSAO' || dUpper.includes('LANÇOU NOTA');
        });

        const dataCriacao = parseSafeDate(inclusaoLog?.data_hora || inclusaoLog?.created_at)
            || parseSafeDate(c.created_at)
            || parseSafeDate(c.data || c.data_emissao)
            || new Date();

        const autorCriacao = inclusaoLog?.usuario_email
            || c.usuario_registro
            || c.responsavel
            || 'Usuário não registrado no log';

        const qtdParcs = (c.financeiro || c.financeiro_parcelado) ? (parseInt(c.qtdParcelas || c.qtd_parcelas || 1)) : 1;

        historyItems.push({
            id: 'compra_init',
            date: dataCriacao,
            user: autorCriacao,
            action: 'NOTA LANÇADA (COMPRAS)',
            icon: 'file-plus',
            markerColor: '#10b981',
            badgeBg: 'rgba(16, 185, 129, 0.12)',
            badgeColor: '#059669',
            title: 'Entrada de Nota Fiscal / Despesa',
            desc: inclusaoLog ? inclusaoLog.descricao : `Nota fiscal ${numNota} lançada no módulo Compras.`,
            details: [
                { label: 'Fornecedor', value: fornNome },
                { label: 'Nº Nota', value: numNota },
                { label: 'Espécie', value: espNome },
                { label: 'Valor Total', value: fmtBRL(valorTotal) },
                { label: 'Itens', value: `${itemsList.length} item(ns)` },
                { label: 'Pagamento', value: `${pgtoNome} (${qtdParcs}x)` }
            ]
        });

        // 3. EVENTOS DE COMPRAS (Alterações, Substituições, Integração, Baixa Direta)
        let hasIntegOrBaixaLog = false;
        comprasLogs.forEach(log => {
            if (inclusaoLog && log.id === inclusaoLog.id) return;
            const act = (log.acao || '').toUpperCase();
            const dUpper = (log.descricao || '').toUpperCase();

            let actionName = act || 'ALTERAÇÃO (COMPRAS)';
            let iconName = 'edit-3';
            let markerCol = '#0284c7';
            let bBg = 'rgba(2, 132, 199, 0.12)';
            let bCol = '#0284c7';
            let eventTitle = 'Alteração na Nota (Compras)';

            if (act.includes('INTEGRA')) {
                hasIntegOrBaixaLog = true;
                actionName = 'INTEGRADA AO FINANCEIRO';
                iconName = 'send';
                markerCol = '#10b981';
                bBg = 'rgba(16, 185, 129, 0.12)';
                bCol = '#059669';
                eventTitle = 'Nota Enviada para o Financeiro';
            } else if (act.includes('BAIXA DIRETA')) {
                hasIntegOrBaixaLog = true;
                actionName = 'BAIXADA SEM INTEGRAR';
                iconName = 'check-square';
                markerCol = '#3b82f6';
                bBg = 'rgba(59, 130, 246, 0.12)';
                bCol = '#2563eb';
                eventTitle = 'Nota Baixada Diretamente em Compras';
            } else if (dUpper.includes('SUBSTITUIU PRODUTO')) {
                actionName = 'SUBSTITUIÇÃO DE PRODUTO';
                iconName = 'refresh-cw';
                markerCol = '#8b5cf6';
                bBg = 'rgba(139, 92, 246, 0.12)';
                bCol = '#7c3aed';
                eventTitle = 'Troca de Item com Ajuste de Estoque';
            }

            historyItems.push({
                id: 'clog_' + log.id,
                date: parseSafeDate(log.data_hora || log.created_at) || new Date(),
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

        // Reconstrução híbrida: alteração cadastral antiga sem log
        if ((c.usuario_alteracao || c.data_alteracao) && !comprasLogs.some(l => (l.acao || '').toUpperCase().includes('ALTERA'))) {
            historyItems.push({
                id: 'compra_edit_hybrid',
                date: parseSafeDate(c.data_alteracao) || dataCriacao,
                user: c.usuario_alteracao || 'Operador',
                action: 'NOTA ALTERADA (COMPRAS)',
                icon: 'edit-3',
                markerColor: '#0284c7',
                badgeBg: 'rgba(2, 132, 199, 0.12)',
                badgeColor: '#0284c7',
                title: 'Alteração Cadastral Registrada',
                desc: 'Nota editada no módulo Compras.',
                details: []
            });
        }

        // Reconstrução híbrida: Integração / Baixa direta sem log
        if (isIntegrada && !hasIntegOrBaixaLog) {
            const dtInt = parseSafeDate(c.dataIntegracao || c.data_integracao) || dataCriacao;
            historyItems.push({
                id: 'compra_integ_hybrid',
                date: dtInt,
                user: 'Setor de Compras',
                action: isBaixadoDireto ? 'BAIXADA SEM INTEGRAR' : 'INTEGRADA AO FINANCEIRO',
                icon: isBaixadoDireto ? 'check-square' : 'send',
                markerColor: isBaixadoDireto ? '#3b82f6' : '#10b981',
                badgeBg: isBaixadoDireto ? 'rgba(59, 130, 246, 0.12)' : 'rgba(16, 185, 129, 0.12)',
                badgeColor: isBaixadoDireto ? '#2563eb' : '#059669',
                title: isBaixadoDireto ? 'Nota Baixada Diretamente em Compras' : 'Nota Enviada para o Financeiro',
                desc: isBaixadoDireto
                    ? 'Nota marcada como paga diretamente sem gerar títulos no Financeiro.'
                    : `Integrada ao módulo Financeiro (${linkedLancamentos.length || qtdParcs} parcela(s)).`,
                details: []
            });
        }

        // Evento de Retorno da Integração
        if (isRetorno) {
            const matchRet = obsRaw.match(/\[RETORNO FINANCEIRO:\s*([^\]]+)\]/);
            const motivoRet = c.motivoRetornoIntegracao || c.motivo_retorno_integracao || (matchRet ? matchRet[1] : 'Excluída/devolvida pelo módulo Financeiro');
            historyItems.push({
                id: 'compra_retorno',
                date: parseSafeDate(c.data_alteracao || c.updated_at || c.dataIntegracao || c.data_integracao) || new Date(),
                user: 'Financeiro → Compras',
                action: 'RETORNOU DA INTEGRAÇÃO',
                icon: 'alert-circle',
                markerColor: '#dc2626',
                badgeBg: 'rgba(220, 38, 38, 0.12)',
                badgeColor: '#dc2626',
                title: 'Nota Devolvida pelo Financeiro',
                desc: `Motivo: ${motivoRet}`,
                details: []
            });
        }

        // 4. EVENTOS DO FINANCEIRO VINCULADO (Baixas, Pagamentos, Estornos, Ajustes de Parcelas)
        finLogs.forEach(log => {
            const act = (log.acao || '').toUpperCase();
            const dUpper = (log.descricao || '').toUpperCase();
            // Ignora log genérico de inclusão do próprio Financeiro se já houver integração
            if (act === 'INCLUSÃO' && dUpper.includes('INTEGROU') && hasIntegOrBaixaLog) return;

            let actionName = 'FINANCEIRO: ALTERAÇÃO';
            let iconName = 'edit-3';
            let markerCol = '#0284c7';
            let bBg = 'rgba(2, 132, 199, 0.12)';
            let bCol = '#0284c7';
            let eventTitle = 'Movimentação no Financeiro';

            if (dUpper.includes('ESTORNO') || dUpper.includes('REVERSÃO')) {
                actionName = 'FINANCEIRO: ESTORNO';
                iconName = 'rotate-ccw';
                markerCol = '#dc2626';
                bBg = 'rgba(220, 38, 38, 0.12)';
                bCol = '#dc2626';
                eventTitle = 'Estorno de Pagamento no Financeiro';
            } else if (dUpper.includes('BAIXOU') || dUpper.includes('PAGAMENTO') || dUpper.includes('LIQUIDOU')) {
                actionName = 'FINANCEIRO: PAGAMENTO';
                iconName = 'check-circle-2';
                markerCol = '#059669';
                bBg = 'rgba(5, 150, 105, 0.12)';
                bCol = '#059669';
                eventTitle = 'Pagamento / Baixa Registrada no Financeiro';
            } else if (dUpper.includes('PARCELA')) {
                actionName = 'FINANCEIRO: PARCELAS';
                iconName = 'calendar-clock';
                markerCol = '#0284c7';
                bBg = 'rgba(2, 132, 199, 0.12)';
                bCol = '#0284c7';
                eventTitle = 'Reajuste de Parcelas no Financeiro';
            }

            historyItems.push({
                id: 'flog_' + log.id,
                date: parseSafeDate(log.data_hora || log.created_at) || new Date(),
                user: log.usuario_email || 'Financeiro',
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

        // Reconstrução híbrida para parcelas liquidadas no Financeiro sem log explícito de baixa
        linkedLancamentos.forEach((l, idx) => {
            const isPagoOuParcial = l.status === 'PAGO' || l.status === 'PARCIAL' || (parseFloat(l.valor_pago) > 0);
            if (!isPagoOuParcial) return;
            const hasLogForLanc = finLogs.some(fl => {
                const d = (fl.descricao || '').toUpperCase();
                const refMatch = (fl.descricao || '').includes(l.id) || (l.codigo_sequencial && (fl.descricao || '').includes(l.codigo_sequencial));
                return refMatch && (d.includes('BAIXOU') || d.includes('PAGAMENTO') || d.includes('LIQUIDOU'));
            });
            if (hasLogForLanc) return;

            const vPago = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
            const dtPgto = parseSafeDate(l.data_pagamento || l.updated_at) || new Date();
            const isParc = l.status === 'PARCIAL';

            historyItems.push({
                id: 'fin_pay_hybrid_' + l.id,
                date: dtPgto,
                user: 'Módulo Financeiro',
                action: isParc ? 'FINANCEIRO: BAIXA PARCIAL' : 'FINANCEIRO: NOTA PAGA',
                icon: isParc ? 'pie-chart' : 'check-circle-2',
                markerColor: isParc ? '#d97706' : '#059669',
                badgeBg: isParc ? 'rgba(217, 119, 6, 0.12)' : 'rgba(5, 150, 105, 0.12)',
                badgeColor: isParc ? '#d97706' : '#059669',
                title: `${l.codigo_sequencial || `Parcela ${idx + 1}`} liquidada no Financeiro`,
                desc: `Pagamento registrado no valor de ${fmtBRL(vPago)}.`,
                details: [
                    { label: 'Título', value: l.codigo_sequencial || `Parc. ${idx + 1}` },
                    { label: 'Valor Pago', value: fmtBRL(vPago) },
                    { label: 'Forma Pgto', value: l.forma_pagamento || '—' },
                    { label: 'Status', value: l.status || 'PAGO' }
                ]
            });
        });

        // 5. Ordenação cronológica decrescente (mais recente no topo com "Situação Atual")
        historyItems.sort((a, b) => b.date.getTime() - a.date.getTime());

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
                                    <div class="v-timeline-title">${item.title}</div>
                                    ${item.desc ? `<div class="v-timeline-desc">${item.desc}</div>` : ''}
                                    ${detailsHtml}
                                    <div class="v-timeline-user">
                                        <i data-lucide="user" style="width:12px; height:12px;"></i> Registrado por: <b>${item.user}</b>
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
        console.error('[showCompraHistory] Erro ao carregar histórico:', err);
        if (container) {
            container.innerHTML = `<div style="text-align:center; padding:2rem; color:#ef4444;">Erro ao montar histórico da nota: ${err.message}</div>`;
        }
    }
};
