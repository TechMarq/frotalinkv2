/**
 * dp.js — Módulo Departamento Pessoal
 * FrotaLink
 *
 * Abas: Dashboard, Funcionários, ASO, Férias, Ponto, EPIs, Uniformes, Benefícios, Contratos, Checklist, Cargos, Histórico
 */

// ============================================================
//  ESTADO GLOBAL
// ============================================================

let sb = null;
let empresaId = null;

// Dados em memória
let dpFuncionarios = [];
let dpAsos = [];
let dpFerias = [];
let dpAtestados = [];
let dpEpis = [];
let dpUniformes = [];
let dpBeneficiosCatalogo = [];
let dpBeneficios = [];
let dpContratos = [];
let dpChecklist = [];
let dpCargos = [];
let dpSetores = [];
let dpEstoqueItens = [];
let dpEstoqueMovs = [];

// Histórico — dados da última consulta on-demand
let histData = [];
let histFiltrosAtivos = {};

// Paginação
const PER_PAGE = 200;
const pages = {
    funcionarios: 1, asos: 1, ferias: 1, ponto: 1, atestados: 1,
    epis: 1, uniformes: 1, beneficios_catalogo: 1, beneficios: 1, contratos: 1, checklist: 1, cargos: 1, setores: 1,
    estoque: 1
};

// Ordenação
const sorts = {
    funcionarios: { key: 'nome_completo', dir: 'asc' },
    asos: { key: 'data_exame', dir: 'desc' },
    ferias: { key: 'periodo_aq_inicio', dir: 'desc' },
    ponto: { key: 'data', dir: 'desc' },
    atestados: { key: 'data_inicio', dir: 'desc' },
    epis: { key: 'data_entrega', dir: 'desc' },
    uniformes: { key: 'data_entrega', dir: 'desc' },
    beneficios_catalogo: { key: 'nome', dir: 'asc' },
    beneficios: { key: 'tipo', dir: 'asc' },
    contratos: { key: 'data_inicio', dir: 'desc' },
    checklist: { key: 'data_avaliacao', dir: 'desc' },
    cargos: { key: 'nome', dir: 'asc' },
    setores: { key: 'nome', dir: 'asc' },
    estoque: { key: 'nome', dir: 'asc' }
};

// IDs em edição
let editIds = {
    funcionario: null, aso: null, ferias: null, ponto: null, atestado: null,
    epi: null, uniforme: null, beneficio_catalogo: null, beneficio: null, contrato: null, checklist: null, cargo: null, setor: null,
    estoque_item: null
};

// Funcionário em visualização
let fichaFuncId = null;

// Critérios do checklist
const CHECKLIST_CRITERIOS = [
    { key: 'pontualidade',      label: 'Pontualidade' },
    { key: 'assiduidade',       label: 'Assiduidade' },
    { key: 'producao',          label: 'Produção/Volume' },
    { key: 'qualidade',         label: 'Qualidade do Trabalho' },
    { key: 'relacionamento',    label: 'Relacionamento Interpessoal' },
    { key: 'iniciativa',        label: 'Iniciativa' },
    { key: 'disciplina',        label: 'Disciplina' },
    { key: 'apresentacao',      label: 'Apresentação Pessoal' },
    { key: 'conhecimento_tecnico', label: 'Conhecimento Técnico' },
    { key: 'adaptacao',         label: 'Adaptação à Empresa' },
];

// ============================================================
//  INICIALIZAÇÃO
// ============================================================

document.addEventListener('DOMContentLoaded', () => {
    // Aguardar auth.js
    function waitAuth(attempts = 0) {
        if (window.authClient) {
            sb = window.authClient;
            empresaId = window.currentEmpresaId;
            init();
        } else if (attempts < 60) {
            setTimeout(() => waitAuth(attempts + 1), 150);
        }
    }
    waitAuth();

    // Preencher filtro de mês atual no ponto
    const hoje = new Date();
    const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
    const mesInput = document.getElementById('ponto-filter-mes');
    if (mesInput) mesInput.value = mesAtual;

    // Estado do formulário aberto para checagem de alterações (dirty check)
    window._estadoInicialModal = '';

    // Atalhos de teclado
    document.addEventListener('keydown', e => {
        // F2: Novo Registro na aba/sub-aba ativa
        if (e.key === 'F2') {
            e.preventDefault();
            abrirNovoRegistroAbaAtiva();
        }
        // Esc: Fechar modal ativo com confirmação
        if (e.key === 'Escape') {
            const openModal = document.querySelector('.dp-modal-overlay.open');
            if (openModal) {
                e.preventDefault();
                fecharModal(openModal.id);
            }
        }
        // Ctrl + Enter: Salvar registro
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            const openModal = document.querySelector('.dp-modal-overlay.open');
            if (openModal) {
                e.preventDefault();
                const saveBtn = openModal.querySelector('.btn-save');
                if (saveBtn) saveBtn.click();
            }
        }
    });

    // Monitorar status do funcionário
    document.getElementById('func-status')?.addEventListener('change', e => {
        const isDesligado = e.target.value === 'DESLIGADO';
        document.getElementById('func-motivo-deslig-wrap').style.display = isDesligado ? 'flex' : 'none';
        document.getElementById('func-data-demissao-wrap').style.display = isDesligado ? 'flex' : 'none';
    });

    // Resultado ASO
    document.getElementById('aso-resultado')?.addEventListener('change', e => {
        const wrap = document.getElementById('aso-restricoes-wrap');
        if (wrap) wrap.style.display = e.target.value === 'APTO_COM_RESTRICOES' ? 'flex' : 'none';
    });

    // Build checklist scores UI
    buildChecklistScores();

    // Injetar dicas visuais de atalhos nos botões
    injetarIndicadoresAtalhos();

    // Aplicar máscaras de formatação nos campos de entrada do funcionário
    bindMasksFuncionario();

    lucide.createIcons();
});

// Helper de aplicar máscara visual
function applyMaskToInput(inputEl, maskFn) {
    if (!inputEl) return;
    inputEl.addEventListener('input', (e) => {
        const start = e.target.selectionStart;
        const oldLen = e.target.value.length;
        e.target.value = maskFn(e.target.value);
        const newLen = e.target.value.length;
        if (start != null) {
            const newPos = Math.max(0, start + (newLen - oldLen));
            e.target.setSelectionRange(newPos, newPos);
        }
    });
}

function cleanDigits(val) {
    if (!val && val !== 0) return null;
    const str = String(val).replace(/\D/g, '');
    return str || null;
}

function cleanAlphaNum(val) {
    if (!val && val !== 0) return null;
    const str = String(val).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    return str || null;
}

function maskCpf(val) {
    if (!val) return '';
    const v = val.replace(/\D/g, '').slice(0, 11);
    if (v.length <= 3) return v;
    if (v.length <= 6) return `${v.slice(0, 3)}.${v.slice(3)}`;
    if (v.length <= 9) return `${v.slice(0, 3)}.${v.slice(3, 6)}.${v.slice(6)}`;
    return `${v.slice(0, 3)}.${v.slice(3, 6)}.${v.slice(6, 9)}-${v.slice(9)}`;
}

function maskRg(val) {
    if (!val) return '';
    const v = val.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 9);
    if (v.length <= 2) return v;
    if (v.length <= 5) return `${v.slice(0, 2)}.${v.slice(2)}`;
    if (v.length <= 8) return `${v.slice(0, 2)}.${v.slice(2, 5)}.${v.slice(5)}`;
    return `${v.slice(0, 2)}.${v.slice(2, 5)}.${v.slice(5, 8)}-${v.slice(8)}`;
}

function maskTelefoneDinamico(val) {
    if (!val) return '';
    const v = val.replace(/\D/g, '').slice(0, 11);
    if (v.length <= 2) return v ? `(${v}` : '';
    if (v.length <= 6) return `(${v.slice(0, 2)}) ${v.slice(2)}`;
    if (v.length <= 10) return `(${v.slice(0, 2)}) ${v.slice(2, 6)}-${v.slice(6)}`;
    return `(${v.slice(0, 2)}) ${v.slice(2, 7)}-${v.slice(7)}`;
}

function maskCep(val) {
    if (!val) return '';
    const v = val.replace(/\D/g, '').slice(0, 8);
    if (v.length <= 5) return v;
    return `${v.slice(0, 5)}-${v.slice(5)}`;
}

function maskPis(val) {
    if (!val) return '';
    const v = val.replace(/\D/g, '').slice(0, 11);
    if (v.length <= 3) return v;
    if (v.length <= 8) return `${v.slice(0, 3)}.${v.slice(3)}`;
    if (v.length <= 10) return `${v.slice(0, 3)}.${v.slice(3, 8)}.${v.slice(8)}`;
    return `${v.slice(0, 3)}.${v.slice(3, 8)}.${v.slice(8, 10)}-${v.slice(10)}`;
}

function bindMasksFuncionario() {
    applyMaskToInput(document.getElementById('func-cpf'), maskCpf);
    applyMaskToInput(document.getElementById('func-rg'), maskRg);
    applyMaskToInput(document.getElementById('func-celular'), maskTelefoneDinamico);
    applyMaskToInput(document.getElementById('func-telefone'), maskTelefoneDinamico);
    applyMaskToInput(document.getElementById('func-emerg-tel'), maskTelefoneDinamico);
    applyMaskToInput(document.getElementById('func-cep'), maskCep);
    applyMaskToInput(document.getElementById('func-pis'), maskPis);
}

async function init() {
    try {
        await Promise.all([
            loadCargos(),
            loadSetores(),
            loadFuncionarios(),
        ]);
        await Promise.all([
            loadAsos(),
            loadFerias(),
            loadAtestados(),
            loadEpis(),
            loadUniformes(),
            loadBeneficiosCatalogo(),
            loadBeneficios(),
            loadContratos(),
            loadChecklist(),
            loadEstoqueItens(),
            loadEstoqueMovs(),
        ]);
        renderDashboard();
        renderFuncionarios();
        renderCargos();
        populateFuncSelects();
        populateEstoqueSelects();
        renderEstoque();
        lucide.createIcons();
    } catch (err) {
        console.error('[DP] Erro na inicialização:', err);
        toast('Erro ao carregar dados. Verifique a conexão.', 'error');
    }
}

// ============================================================
//  CARREGAMENTO DE DADOS
// ============================================================

async function loadFuncionarios() {
    const { data, error } = await sb.from('dp_funcionarios')
        .select('*')
        .order('nome_completo', { ascending: true });
    if (!error) dpFuncionarios = data || [];
}

async function loadCargos() {
    const { data, error } = await sb.from('dp_cargos')
        .select('*')
        .order('nome', { ascending: true });
    if (!error) dpCargos = data || [];
}

async function loadSetores() {
    const { data, error } = await sb.from('dp_setores')
        .select('*')
        .order('nome', { ascending: true });
    if (!error) dpSetores = data || [];
}

async function loadAsos() {
    // VIEW: view_dp_asos já inclui funcionario_nome via JOIN com dp_funcionarios
    const { data, error } = await sb.from('view_dp_asos')
        .select('*')
        .order('data_exame', { ascending: false });
    if (!error) {
        dpAsos = data || [];
    }
}

async function loadFerias() {
    // VIEW: view_dp_ferias já inclui funcionario_nome via JOIN com dp_funcionarios
    const { data, error } = await sb.from('view_dp_ferias')
        .select('*')
        .order('periodo_aq_inicio', { ascending: false });
    if (!error) {
        dpFerias = data || [];
    }
}

async function loadAtestados() {
    // VIEW: view_dp_atestados já inclui funcionario_nome via JOIN com dp_funcionarios
    const { data, error } = await sb.from('view_dp_atestados')
        .select('*')
        .order('data_inicio', { ascending: false });
    if (!error) {
        dpAtestados = data || [];
    }
}

async function loadEpis() {
    // VIEW: view_dp_epis já inclui funcionario_nome via JOIN com dp_funcionarios
    const { data, error } = await sb.from('view_dp_epis')
        .select('*')
        .order('data_entrega', { ascending: false });
    if (!error) {
        dpEpis = data || [];
    }
}

async function loadUniformes() {
    // VIEW: view_dp_uniformes já inclui funcionario_nome via JOIN com dp_funcionarios
    const { data, error } = await sb.from('view_dp_uniformes')
        .select('*')
        .order('data_entrega', { ascending: false });
    if (!error) {
        dpUniformes = data || [];
    }
}

async function loadBeneficiosCatalogo() {
    try {
        const { data, error } = await sb.from('dp_beneficios_catalogo')
            .select('*')
            .order('nome', { ascending: true });
        if (!error) {
            dpBeneficiosCatalogo = data || [];
            populateBeneficiosCatalogoSelect();
        } else {
            console.warn('[DP] Erro ao carregar dp_beneficios_catalogo:', error);
            dpBeneficiosCatalogo = [];
        }
    } catch (e) {
        console.warn('[DP] Exceção ao carregar dp_beneficios_catalogo:', e);
        dpBeneficiosCatalogo = [];
    }
}

async function loadBeneficios() {
    // VIEW: view_dp_beneficios já inclui funcionario_nome via JOIN com dp_funcionarios
    const { data, error } = await sb.from('view_dp_beneficios')
        .select('*')
        .order('tipo', { ascending: true });
    if (!error) {
        dpBeneficios = data || [];
    }
}

async function loadContratos() {
    // VIEW: view_dp_contratos_exp já inclui funcionario_nome via JOIN com dp_funcionarios
    const { data, error } = await sb.from('view_dp_contratos_exp')
        .select('*')
        .order('data_inicio', { ascending: false });
    if (!error) {
        dpContratos = data || [];
    }
}

async function loadChecklist() {
    // VIEW: view_dp_checklist_exp já inclui funcionario_nome via JOIN com dp_funcionarios
    const { data, error } = await sb.from('view_dp_checklist_exp')
        .select('*')
        .order('data_avaliacao', { ascending: false });
    if (!error) {
        dpChecklist = data || [];
    }
}

async function loadEstoqueItens() {
    const { data, error } = await sb.from('dp_estoque_itens')
        .select('*')
        .order('nome', { ascending: true });
    if (!error) {
        dpEstoqueItens = data || [];
    }
}

async function loadEstoqueMovs() {
    const { data, error } = await sb.from('dp_estoque_movimentacoes')
        .select('*')
        .order('data', { ascending: false });
    if (!error) {
        dpEstoqueMovs = data || [];
    }
}

// ============================================================
//  POPULATE SELECTS
// ============================================================

function populateFuncSelects() {
    const ativos = dpFuncionarios.filter(f => f.status !== 'DESLIGADO');
    const todos = dpFuncionarios;
    const selects = [
        { id: 'aso-func-id', list: ativos },
        { id: 'ferias-func-id', list: ativos },
        { id: 'ponto-func-id', list: ativos },
        { id: 'atestado-func-id', list: ativos },
        { id: 'epi-func-id', list: ativos },
        { id: 'unif-func-id', list: ativos },
        { id: 'benef-func-id', list: ativos },
        { id: 'contr-func-id', list: ativos },
        { id: 'check-func-id', list: ativos },
    ];
    selects.forEach(({ id, list }) => {
        const el = document.getElementById(id);
        if (!el) return;
        const cur = el.value;
        el.innerHTML = '<option value="">Selecione o funcionário</option>';
        list.sort((a, b) => a.nome_completo.localeCompare(b.nome_completo))
            .forEach(f => {
                const opt = document.createElement('option');
                opt.value = f.id;
                opt.textContent = `${f.nome_completo}${f.matricula ? ' [' + f.matricula + ']' : ''}`;
                el.appendChild(opt);
            });
        if (cur) el.value = cur;
    });

    // Populate cargo select no modal funcionário
    const cargoSel = document.getElementById('func-cargo-id');
    if (cargoSel) {
        const cur = cargoSel.value;
        cargoSel.innerHTML = '<option value="">Selecione o cargo</option>';
        dpCargos.filter(c => c.ativo !== false).forEach(c => {
            const opt = document.createElement('option');
            opt.value = c.id;
            opt.textContent = c.nome;
            cargoSel.appendChild(opt);
        });
        if (cur) cargoSel.value = cur;
    }

    // Populate setor select no modal funcionário
    const setorSel = document.getElementById('func-setor');
    if (setorSel) {
        const cur = setorSel.value;
        setorSel.innerHTML = '<option value="">Selecione o setor</option>';
        // Mesclar setores cadastrados na tabela com setores existentes em funcionários
        const setoresCadastrados = dpSetores.filter(s => s.ativo !== false).map(s => s.nome);
        const todosSetores = [...new Set([...setoresCadastrados, ...dpFuncionarios.map(f => f.setor).filter(Boolean)])].sort();
        todosSetores.forEach(s => {
            const opt = document.createElement('option');
            opt.value = s;
            opt.textContent = s;
            setorSel.appendChild(opt);
        });
        if (cur) setorSel.value = cur;
    }

    // Filtros de cargo e setor em funcionários
    const cargosUnicos = [...new Set(dpFuncionarios.map(f => f.cargo_nome).filter(Boolean))].sort();
    const setoresCadastrados = dpSetores.filter(s => s.ativo !== false).map(s => s.nome);
    const setoresUnicos = [...new Set([...setoresCadastrados, ...dpFuncionarios.map(f => f.setor).filter(Boolean)])].sort();
    const selCargo = document.getElementById('func-filter-cargo');
    const selSetor = document.getElementById('func-filter-setor');
    if (selCargo) {
        selCargo.innerHTML = '<option value="">Todos os Cargos</option>';
        cargosUnicos.forEach(c => selCargo.innerHTML += `<option value="${c}">${c}</option>`);
    }
    if (selSetor) {
        selSetor.innerHTML = '<option value="">Todos os Setores</option>';
        setoresUnicos.forEach(s => selSetor.innerHTML += `<option value="${s}">${s}</option>`);
    }

    // Populate hist-func-id (todos os funcionários)
    const histFuncSel = document.getElementById('hist-func-id');
    if (histFuncSel) {
        const cur = histFuncSel.value;
        histFuncSel.innerHTML = '<option value="">Todos</option>';
        [...dpFuncionarios].sort((a,b) => a.nome_completo.localeCompare(b.nome_completo)).forEach(f => {
            const opt = document.createElement('option');
            opt.value = f.id;
            opt.textContent = `${f.nome_completo}${f.matricula ? ' [' + f.matricula + ']' : ''}`;
            histFuncSel.appendChild(opt);
        });
        if (cur) histFuncSel.value = cur;
    }
}

function populateEstoqueSelects() {
    // 1. Populate EPI selection in EPI modal
    const epiSelect = document.getElementById('epi-estoque-id');
    if (epiSelect) {
        const cur = epiSelect.value;
        epiSelect.innerHTML = '<option value="">Selecione o EPI no estoque...</option>';
        dpEstoqueItens.filter(i => i.tipo === 'EPI').forEach(i => {
            const opt = document.createElement('option');
            opt.value = i.id;
            opt.textContent = `${i.nome} (Saldo: ${i.quantidade_atual}) ${i.ca_numero ? '[CA ' + i.ca_numero + ']' : ''}`;
            epiSelect.appendChild(opt);
        });
        if (cur) epiSelect.value = cur;
    }

    // 2. Populate Uniform selection in Uniform modal
    const unifSelect = document.getElementById('unif-estoque-id');
    if (unifSelect) {
        const cur = unifSelect.value;
        unifSelect.innerHTML = '<option value="">Selecione o uniforme no estoque...</option>';
        dpEstoqueItens.filter(i => i.tipo === 'UNIFORME').forEach(i => {
            const opt = document.createElement('option');
            opt.value = i.id;
            const varDetails = [i.tamanho ? `Tam: ${i.tamanho}` : '', i.cor ? `Cor: ${i.cor}` : '', i.condicao ? `Condição: ${i.condicao}` : ''].filter(Boolean).join(' | ');
            opt.textContent = `${i.nome} ${varDetails ? '[' + varDetails + ']' : ''} (Saldo: ${i.quantidade_atual})`;
            unifSelect.appendChild(opt);
        });
        if (cur) unifSelect.value = cur;
    }

    // 3. Populate Item selection in Stock Movement modal
    const movSelect = document.getElementById('est-mov-item-id');
    if (movSelect) {
        const cur = movSelect.value;
        movSelect.innerHTML = '<option value="">Selecione o item...</option>';
        dpEstoqueItens.forEach(i => {
            const opt = document.createElement('option');
            opt.value = i.id;
            const detail = i.tipo === 'EPI' ? (i.ca_numero ? 'CA ' + i.ca_numero : '') : (i.tamanho || '');
            opt.textContent = `[${i.tipo}] ${i.nome} ${detail ? '(' + detail + ')' : ''} - Saldo: ${i.quantidade_atual}`;
            movSelect.appendChild(opt);
        });
        if (cur) movSelect.value = cur;
    }
}

// ============================================================
//  DASHBOARD
// ============================================================

function renderDashboard() {
    const hoje = new Date(); hoje.setHours(0,0,0,0);
    const em30 = new Date(hoje); em30.setDate(hoje.getDate() + 30);
    const em15 = new Date(hoje); em15.setDate(hoje.getDate() + 15);
    const em60 = new Date(hoje); em60.setDate(hoje.getDate() + 60);

    // KPIs
    const ativos = dpFuncionarios.filter(f => f.status === 'ATIVO');
    const elKpiTotal = document.getElementById('kpi-total-func');
    if (elKpiTotal) elKpiTotal.textContent = ativos.length;
    const elKpiTotalSub = document.getElementById('kpi-total-func-sub');
    if (elKpiTotalSub) elKpiTotalSub.textContent = `${dpFuncionarios.filter(f => f.status !== 'DESLIGADO').length} total (com afastados/férias)`;

    // ASOs vencidos / vencendo em 30 dias
    const asosAlert = dpAsos.filter(a => {
        if (!a.data_vencimento) return false;
        const v = new Date(a.data_vencimento + 'T00:00:00');
        return v <= em30;
    });
    const elAsosVenc = document.getElementById('kpi-asos-venc');
    if (elAsosVenc) elAsosVenc.textContent = asosAlert.length;
    const asoVenc = asosAlert.filter(a => new Date(a.data_vencimento + 'T00:00:00') < hoje).length;
    const asoAVencer = asosAlert.length - asoVenc;
    const elAsosSub = document.getElementById('kpi-asos-sub');
    if (elAsosSub) elAsosSub.textContent = `${asoVenc} vencidos, ${asoAVencer} a vencer`;

    // Contratos vencendo em 15 dias
    const contrAlerts = dpContratos.filter(c => {
        const dates = [c.data_fim_45, c.data_fim_90].filter(Boolean);
        return dates.some(d => {
            const dt = new Date(d + 'T00:00:00');
            return dt >= hoje && dt <= em15;
        });
    });
    const elContrVenc = document.getElementById('kpi-contr-venc');
    if (elContrVenc) elContrVenc.textContent = contrAlerts.length;

    // Em férias hoje
    const emFerias = dpFuncionarios.filter(f => f.status === 'FERIAS').length;
    const feriasProg = dpFerias.filter(f => {
        if (!f.data_inicio_gozo || !f.data_fim_gozo) return false;
        const ini = new Date(f.data_inicio_gozo + 'T00:00:00');
        const fim = new Date(f.data_fim_gozo + 'T00:00:00');
        return hoje >= ini && hoje <= fim;
    }).length;
    const elFeriasHoje = document.getElementById('kpi-ferias-hoje');
    if (elFeriasHoje) elFeriasHoje.textContent = Math.max(emFerias, feriasProg);

    // Afastados
    const afastados = dpAtestados.filter(a => a.status === 'ATIVO').length;
    const elAfastados = document.getElementById('kpi-afastados');
    if (elAfastados) elAfastados.textContent = afastados;

    // EPIs / CA vencendo em 60 dias
    const episAlert = dpEpis.filter(e => {
        if (!e.ca_vencimento) return false;
        const v = new Date(e.ca_vencimento + 'T00:00:00');
        return v <= em60;
    });
    const elEpisVenc = document.getElementById('kpi-epis-venc');
    if (elEpisVenc) elEpisVenc.textContent = episAlert.length;

    // Férias vencidas / concessivo expirando
    const feriasVencidas = dpFerias.filter(f => f.status !== 'CONCLUIDA' && f.periodo_conc_fim && new Date(f.periodo_conc_fim + 'T00:00:00') <= em60);
    const feriasExpiringCount = feriasVencidas.length;

    // Atualiza os novos Cards no topo do DP
    const cardAsoVal = document.getElementById('kpi-card-aso');
    if (cardAsoVal) cardAsoVal.textContent = asosAlert.length;
    const cardAsoSub = document.getElementById('kpi-card-aso-sub');
    if (cardAsoSub) cardAsoSub.textContent = `${asoVenc} vencidos, ${asoAVencer} a vencer em 30d`;

    const cardFeriasVal = document.getElementById('kpi-card-ferias');
    if (cardFeriasVal) cardFeriasVal.textContent = feriasExpiringCount;
    const cardFeriasSub = document.getElementById('kpi-card-ferias-sub');
    if (cardFeriasSub) {
        const concVencidas = feriasVencidas.filter(f => new Date(f.periodo_conc_fim + 'T00:00:00') < hoje).length;
        cardFeriasSub.textContent = `${concVencidas} vencidas, ${feriasExpiringCount - concVencidas} alerta concessivo`;
    }

    const cardEpisVal = document.getElementById('kpi-card-epis');
    if (cardEpisVal) cardEpisVal.textContent = episAlert.length;
    const cardEpisSub = document.getElementById('kpi-card-epis-sub');
    if (cardEpisSub) {
        const episVencidos = episAlert.filter(e => new Date(e.ca_vencimento + 'T00:00:00') < hoje).length;
        cardEpisSub.textContent = `${episVencidos} vencidos, ${episAlert.length - episVencidos} vencendo em 60d`;
    }

    const cardContrVal = document.getElementById('kpi-card-contratos');
    if (cardContrVal) cardContrVal.textContent = contrAlerts.length;
    const cardContrSub = document.getElementById('kpi-card-contratos-sub');
    if (cardContrSub) cardContrSub.textContent = `${contrAlerts.length} vencendo em 15 dias`;

    // Aniversariantes do mês
    const mesAtual = hoje.getMonth() + 1;
    const aniversariantes = dpFuncionarios
        .filter(f => f.data_nascimento && f.status !== 'DESLIGADO')
        .map(f => {
            const d = new Date(f.data_nascimento + 'T00:00:00');
            return { ...f, mesAniv: d.getMonth() + 1, diaAniv: d.getDate() };
        })
        .filter(f => f.mesAniv === mesAtual)
        .sort((a, b) => a.diaAniv - b.diaAniv);

    const anivEl = document.getElementById('dash-aniversariantes');
    if (anivEl) {
        if (aniversariantes.length === 0) {
            anivEl.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:1rem;font-size:0.85rem;">Nenhum aniversariante este mês 🎂</div>';
        } else {
            anivEl.innerHTML = aniversariantes.slice(0, 8).map(f => {
                const iniciais = f.nome_completo.split(' ').slice(0, 2).map(n => n[0]).join('');
                const isHoje = f.diaAniv === hoje.getDate();
                return `
                    <div class="aniv-item" style="${isHoje ? 'border-color: var(--pink); background: rgba(236,72,153,0.08);' : ''}">
                        <div class="aniv-avatar" style="${isHoje ? 'background: linear-gradient(135deg, #ec4899, #f43f5e);' : ''}">${iniciais}</div>
                        <div class="aniv-info">
                            <div class="aniv-nome">${f.nome_completo}${isHoje ? ' 🎉' : ''}</div>
                            <div class="aniv-data">Dia ${f.diaAniv} • ${f.cargo_nome || f.setor || 'Funcionário'}</div>
                        </div>
                    </div>`;
            }).join('');
        }
    }

    // Alertas gerais
    const alertList = document.getElementById('dash-alertas');
    const alertas = [];
    asosAlert.forEach(a => {
        const v = new Date(a.data_vencimento + 'T00:00:00');
        const vencido = v < hoje;
        alertas.push({
            tipo: vencido ? 'danger' : 'warning',
            icone: 'stethoscope',
            msg: `ASO ${a.tipo} de <b>${a.funcionario_nome}</b> ${vencido ? 'VENCIDO' : 'vence em ' + formatDate(a.data_vencimento)}`
        });
    });
    contrAlerts.forEach(c => {
        const periodo = new Date(c.data_fim_45 + 'T00:00:00') >= hoje && new Date(c.data_fim_45 + 'T00:00:00') <= em15 ? '45 dias' : '90 dias';
        alertas.push({
            tipo: 'warning',
            icone: 'file-text',
            msg: `Contrato de experiência (<b>${periodo}</b>) de <b>${c.funcionario_nome}</b> vence em breve`
        });
    });
    episAlert.forEach(e => {
        const v = new Date(e.ca_vencimento + 'T00:00:00');
        const vencido = v < hoje;
        alertas.push({
            tipo: vencido ? 'danger' : 'warning',
            icone: 'hard-hat',
            msg: `CA do EPI <b>${e.nome_epi}</b> (${e.funcionario_nome}) ${vencido ? 'VENCIDO' : 'vencendo'}`
        });
    });
    // Férias vencidas (concessivo expirado)
    dpFerias.filter(f => f.status !== 'CONCLUIDA' && f.status !== 'VENCIDA' && f.periodo_conc_fim && new Date(f.periodo_conc_fim + 'T00:00:00') < hoje).forEach(f => {
        alertas.push({ tipo: 'danger', icone: 'umbrella', msg: `Férias de <b>${f.funcionario_nome}</b> vencidas (período concessivo expirado)` });
    });

    if (alertList) {
        if (alertas.length === 0) {
            alertList.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:1rem;font-size:0.85rem;">✅ Sem alertas críticos no momento</div>';
        } else {
            alertList.innerHTML = alertas.slice(0, 8).map(a => `
                <div class="alert-item" style="${a.tipo === 'danger' ? 'border-color:rgba(239,68,68,0.3);background:rgba(239,68,68,0.05);' : 'border-color:rgba(245,158,11,0.3);background:rgba(245,158,11,0.05);'}">
                    <i data-lucide="${a.icone}" style="width:16px;flex-shrink:0;color:${a.tipo === 'danger' ? '#f87171' : '#fcd34d'};"></i>
                    <span style="font-size:0.84rem;">${a.msg}</span>
                </div>`).join('');
            lucide.createIcons();
        }
    }

    // Férias programadas
    const feriasProx = dpFerias
        .filter(f => f.data_inicio_gozo && new Date(f.data_inicio_gozo + 'T00:00:00') <= em60 && f.status !== 'CONCLUIDA')
        .sort((a, b) => new Date(a.data_inicio_gozo) - new Date(b.data_inicio_gozo));

    const dashFerProg = document.getElementById('dash-ferias-prog');
    if (dashFerProg) {
        if (feriasProx.length === 0) {
            dashFerProg.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:1rem;font-size:0.85rem;">Nenhuma férias programada para os próximos 60 dias</div>';
        } else {
            dashFerProg.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:0.75rem;">` +
                feriasProx.map(f => {
                    const emGozo = hoje >= new Date(f.data_inicio_gozo + 'T00:00:00');
                    return `
                    <div style="display:flex;align-items:center;gap:0.75rem;padding:0.75rem 1rem;background:rgba(14,165,233,0.05);border:1px solid rgba(14,165,233,0.15);border-radius:10px;">
                        <i data-lucide="umbrella" style="width:18px;color:var(--primary);flex-shrink:0;"></i>
                        <div style="flex:1;">
                            <div style="font-weight:600;font-size:0.88rem;">${f.funcionario_nome}</div>
                            <div style="font-size:0.78rem;color:var(--text-muted);">${formatDate(f.data_inicio_gozo)} → ${formatDate(f.data_fim_gozo)} (${f.dias_gozados || '?'} dias)</div>
                        </div>
                        <span class="badge ${emGozo ? 'badge-ferias' : 'badge-pendente'}">${emGozo ? 'Em Gozo' : 'Programada'}</span>
                    </div>`;
                }).join('') + '</div>';
            lucide.createIcons();
        }
    }

    // Banner de alertas críticos no topo da página
    const criticos = alertas.filter(a => a.tipo === 'danger');
    const banner = document.getElementById('dp-alert-banner');
    if (criticos.length > 0 && banner) {
        banner.style.display = 'flex';
        banner.innerHTML = `
            <i data-lucide="alert-triangle" style="width:18px;flex-shrink:0;"></i>
            <span><b>${criticos.length} alerta(s) crítico(s):</b> ${criticos.slice(0,2).map(a => a.msg.replace(/<b>/g,'').replace(/<\/b>/g,'')).join(' | ')}${criticos.length > 2 ? ` e mais ${criticos.length - 2}...` : ''}</span>`;
        banner.className = 'alert-banner';
        lucide.createIcons();
    }
}

// ============================================================
//  RENDER: FUNCIONÁRIOS
// ============================================================

function renderFuncionarios() {
    const search = (document.getElementById('func-search')?.value || '').toLowerCase();
    const filterStatus = document.getElementById('func-filter-status')?.value || '';
    const filterCargo = document.getElementById('func-filter-cargo')?.value || '';
    const filterSetor = document.getElementById('func-filter-setor')?.value || '';

    let list = dpFuncionarios.filter(f => {
        const s = `${f.nome_completo} ${f.cpf || ''} ${f.matricula || ''}`.toLowerCase();
        if (search && !s.includes(search)) return false;
        if (filterStatus && f.status !== filterStatus) return false;
        if (filterCargo && f.cargo_nome !== filterCargo) return false;
        if (filterSetor && f.setor !== filterSetor) return false;
        return true;
    });

    list = semanticSort(list, sorts.funcionarios);
    const { page, total } = paginate('funcionarios', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('func-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="table-empty">
            <i data-lucide="users" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>
            Nenhum funcionário encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(f => `
        <tr>
            <td data-label="Matrícula">${f.matricula || '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Nome" style="font-weight:600;">
                <a href="javascript:void(0)" onclick="verFicha('${f.id}')" style="color:var(--text-main); text-decoration:none; transition:color 0.15s; display:inline-flex; align-items:center; gap:0.5rem;" onmouseover="this.style.color='var(--primary)'" onmouseout="this.style.color='var(--text-main)'" title="Clique para abrir a ficha de ${f.nome_completo}">
                    ${f.foto_url ? `<img src="${String(f.foto_url).replace(/"/g, '&quot;')}" class="dp-table-avatar" alt="">` : `<span class="dp-table-avatar">${getDpInitials(f.nome_completo)}</span>`}
                    <span>${f.nome_completo}</span>
                </a>
            </td>
            <td data-label="Cargo">${f.cargo_nome || '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Setor">${f.setor || '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Admissão">${formatDate(f.data_admissao)}</td>
            <td data-label="Aniversário">${formatBirthday(f.data_nascimento)}</td>
            <td data-label="Status"><span class="badge badge-${(f.status||'').toLowerCase().replace('_','')}">${labelStatus(f.status)}</span></td>
            <td data-label="Ações" style="white-space:nowrap;">
                <button class="btn-icon" onclick="verFicha('${f.id}')" title="Ver Ficha"><i data-lucide="eye"></i></button>
                <button class="btn-icon" onclick="editarFuncionario('${f.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                <button class="btn-icon danger" onclick="deletarRegistro('funcionario','${f.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
            </td>
        </tr>`).join('');

    renderPagination('func-pagination', 'func-page-info', page, total, list.length, 'renderFuncionarios');
    lucide.createIcons();
}

// ============================================================
//  RENDER: ASO
// ============================================================

function renderAsos() {
    const search = (document.getElementById('aso-search')?.value || '').toLowerCase();
    const filterTipo = document.getElementById('aso-filter-tipo')?.value || '';
    const filterResultado = document.getElementById('aso-filter-resultado')?.value || '';
    const filterVenc = document.getElementById('aso-filter-venc')?.value || '';
    const hoje = new Date(); hoje.setHours(0,0,0,0);

    let list = dpAsos.filter(a => {
        if (search && !a.funcionario_nome.toLowerCase().includes(search)) return false;
        if (filterTipo && a.tipo !== filterTipo) return false;
        if (filterResultado && a.resultado !== filterResultado) return false;
        if (filterVenc && a.data_vencimento) {
            const v = new Date(a.data_vencimento + 'T00:00:00');
            const em30 = new Date(hoje); em30.setDate(hoje.getDate() + 30);
            const em60 = new Date(hoje); em60.setDate(hoje.getDate() + 60);
            if (filterVenc === 'vencido' && v >= hoje) return false;
            if (filterVenc === '30dias' && (v < hoje || v > em30)) return false;
            if (filterVenc === '60dias' && (v < hoje || v > em60)) return false;
        }
        return true;
    });

    list = semanticSort(list, sorts.asos);
    const { page, total } = paginate('asos', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('aso-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="table-empty"><i data-lucide="stethoscope" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum ASO encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(a => {
        const vencStatus = getVencStatus(a.data_vencimento);
        return `
            <tr>
                <td data-label="Funcionário" style="font-weight:600;">${a.funcionario_nome}</td>
                <td data-label="Tipo"><span class="badge badge-info">${labelAsoTipo(a.tipo)}</span></td>
                <td data-label="Data Exame">${formatDate(a.data_exame)}</td>
                <td data-label="Vencimento">${a.data_vencimento ? `<span class="badge ${vencStatus.cls}">${formatDate(a.data_vencimento)}</span>` : '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Resultado"><span class="badge badge-${(a.resultado||'').toLowerCase().replace('_com_','_')}">${labelAsoResultado(a.resultado)}</span></td>
                <td data-label="Clínica">${a.clinica || a.medico_nome || '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Ações" style="white-space:nowrap;">
                    <button class="btn-icon" onclick="editarAso('${a.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                    <button class="btn-icon danger" onclick="deletarRegistro('aso','${a.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
                </td>
            </tr>`;
    }).join('');

    renderPagination('aso-pagination', 'aso-page-info', page, total, list.length, 'renderAsos');
    lucide.createIcons();
}

// ============================================================
//  RENDER: FÉRIAS
// ============================================================

function renderFerias() {
    const search = (document.getElementById('ferias-search')?.value || '').toLowerCase();
    const filterStatus = document.getElementById('ferias-filter-status')?.value || '';

    let list = dpFerias.filter(f => {
        if (search && !f.funcionario_nome.toLowerCase().includes(search)) return false;
        if (filterStatus && f.status !== filterStatus) return false;
        return true;
    });

    list = semanticSort(list, sorts.ferias);
    const { page, total } = paginate('ferias', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('ferias-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="table-empty"><i data-lucide="umbrella" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum registro de férias encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(f => {
        const statusMap = { AQUISITIVO: 'info', PROGRAMADA: 'pendente', EM_GOZO: 'ferias', CONCLUIDA: 'ok', VENCIDA: 'vencido' };
        const hoje = new Date(); hoje.setHours(0,0,0,0);
        const concVenc = f.periodo_conc_fim ? new Date(f.periodo_conc_fim + 'T00:00:00') : null;
        const isVencida = concVenc && concVenc < hoje && f.status !== 'CONCLUIDA';
        return `
            <tr ${isVencida ? 'style="background:rgba(239,68,68,0.04);"' : ''}>
                <td data-label="Funcionário" style="font-weight:600;">${f.funcionario_nome}</td>
                <td data-label="Período Aquisitivo">${formatDate(f.periodo_aq_inicio)} → ${formatDate(f.periodo_aq_fim)}</td>
                <td data-label="Limite Concessivo">${concVenc ? `<span style="color:${isVencida?'#f87171':''};">${formatDate(f.periodo_conc_fim)}</span>` : '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Gozo">${f.data_inicio_gozo ? `${formatDate(f.data_inicio_gozo)} → ${formatDate(f.data_fim_gozo)}` : '<span style="color:var(--text-muted)">Não programado</span>'}</td>
                <td data-label="Dias">${f.dias_gozados || '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Status"><span class="badge badge-${statusMap[f.status]||'pendente'}">${labelFeriasStatus(f.status)}</span></td>
                <td data-label="Ações" style="white-space:nowrap;">
                    <button class="btn-icon" onclick="editarFerias('${f.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                    <button class="btn-icon danger" onclick="deletarRegistro('ferias','${f.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
                </td>
            </tr>`;
    }).join('');

    renderPagination('ferias-pagination', 'ferias-page-info', page, total, list.length, 'renderFerias');
    lucide.createIcons();
}


// ============================================================
//  RENDER: ATESTADOS
// ============================================================

function renderAtestados() {
    const search = (document.getElementById('atestado-search')?.value || '').toLowerCase();
    const filterTipo = document.getElementById('atestado-filter-tipo')?.value || '';
    const filterStatus = document.getElementById('atestado-filter-status')?.value || '';

    let list = dpAtestados.filter(a => {
        if (search && !a.funcionario_nome.toLowerCase().includes(search)) return false;
        if (filterTipo && a.tipo !== filterTipo) return false;
        if (filterStatus && a.status !== filterStatus) return false;
        return true;
    });

    list = semanticSort(list, sorts.atestados);
    const { page, total } = paginate('atestados', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('atestado-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="table-empty"><i data-lucide="file-heart" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum atestado encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(a => `
        <tr>
            <td data-label="Funcionário" style="font-weight:600;">${a.funcionario_nome}</td>
            <td data-label="Tipo"><span class="badge badge-info">${labelAtestadoTipo(a.tipo)}</span></td>
            <td data-label="Início">${formatDate(a.data_inicio)}</td>
            <td data-label="Fim">${a.data_fim ? formatDate(a.data_fim) : '<span style="color:var(--text-muted)">Em aberto</span>'}</td>
            <td data-label="Dias">${a.dias || '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="CID">${a.cid || '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Status"><span class="badge ${a.status === 'ATIVO' ? 'badge-afastado' : 'badge-ok'}">${a.status}</span></td>
            <td data-label="Ações" style="white-space:nowrap;">
                <button class="btn-icon" onclick="editarAtestado('${a.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                <button class="btn-icon danger" onclick="deletarRegistro('atestado','${a.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
            </td>
        </tr>`).join('');

    renderPagination('atestado-pagination', 'atestado-page-info', page, total, list.length, 'renderAtestados');
    lucide.createIcons();
}

// ============================================================
//  RENDER: EPIs
// ============================================================

function renderEpis() {
    const search = (document.getElementById('epi-search')?.value || '').toLowerCase();
    const filterMotivo = document.getElementById('epi-filter-motivo')?.value || '';
    const filterCa = document.getElementById('epi-filter-ca')?.value || '';
    const hoje = new Date(); hoje.setHours(0,0,0,0);
    const em60 = new Date(hoje); em60.setDate(hoje.getDate() + 60);

    let list = dpEpis.filter(e => {
        const s = `${e.funcionario_nome} ${e.nome_epi}`.toLowerCase();
        if (search && !s.includes(search)) return false;
        if (filterMotivo && e.motivo !== filterMotivo) return false;
        if (filterCa && e.ca_vencimento) {
            const v = new Date(e.ca_vencimento + 'T00:00:00');
            if (filterCa === 'vencido' && v >= hoje) return false;
            if (filterCa === 'vencendo' && (v < hoje || v > em60)) return false;
        }
        return true;
    });

    list = semanticSort(list, sorts.epis);
    const { page, total } = paginate('epis', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('epi-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="table-empty"><i data-lucide="hard-hat" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum EPI encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(e => {
        const vencStatus = getVencStatus(e.ca_vencimento);
        return `
            <tr>
                <td data-label="Funcionário" style="font-weight:600;">${e.funcionario_nome}</td>
                <td data-label="EPI">${e.nome_epi}</td>
                <td data-label="Nº CA">${e.ca_numero || '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Venc. CA">${e.ca_vencimento ? `<span class="badge ${vencStatus.cls}">${formatDate(e.ca_vencimento)}</span>` : '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Entrega">${formatDate(e.data_entrega)}</td>
                <td data-label="Motivo"><span class="badge badge-info">${e.motivo || '—'}</span></td>
                <td data-label="Recebido"><span class="badge ${e.assinatura_recebido ? 'badge-ok' : 'badge-vencido'}">${e.assinatura_recebido ? '✓ Assinou' : 'Pendente'}</span></td>
                <td data-label="Ações" style="white-space:nowrap;">
                    <button class="btn-icon" onclick="editarEpi('${e.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                    <button class="btn-icon danger" onclick="deletarRegistro('epi','${e.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
                </td>
            </tr>`;
    }).join('');

    renderPagination('epi-pagination', 'epi-page-info', page, total, list.length, 'renderEpis');
    lucide.createIcons();
}

// ============================================================
//  RENDER: UNIFORMES
// ============================================================

function renderUniformes() {
    const search = (document.getElementById('uniforme-search')?.value || '').toLowerCase();
    const filterEstado = document.getElementById('uniforme-filter-estado')?.value || '';

    let list = dpUniformes.filter(u => {
        const s = `${u.funcionario_nome} ${u.item}`.toLowerCase();
        if (search && !s.includes(search)) return false;
        if (filterEstado && (u.estado || '') !== filterEstado) return false;
        return true;
    });

    list = semanticSort(list, sorts.uniformes);
    const { page, total } = paginate('uniformes', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('uniforme-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="table-empty"><i data-lucide="shirt" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum uniforme encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    const estadoColors = { 
        NOVO: 'ok', 
        USADO_BOM: 'ferias', 
        SEMI_NOVO: 'ferias', 
        RESERVADO: 'afastado', 
        BOM: 'ferias', 
        DESGASTADO: 'afastado', 
        DANIFICADO: 'vencido' 
    };

    const estadoLabels = {
        NOVO: 'Novo',
        USADO_BOM: 'Usado - Bom Estado',
        SEMI_NOVO: 'Semi-Novo',
        RESERVADO: 'Reservado',
        BOM: 'Bom',
        DESGASTADO: 'Desgastado',
        DANIFICADO: 'Danificado'
    };

    tbody.innerHTML = slice.map(u => {
        const estVal = u.estado || 'NOVO';
        const estBadgeClass = estadoColors[estVal] || 'info';
        const estText = estadoLabels[estVal] || estVal;

        // Vencimento e status de troca
        let vencStr = '<span style="color:var(--text-muted)">—</span>';
        if (u.data_vencimento) {
            const dtVenc = new Date(u.data_vencimento + 'T00:00:00');
            const hoje = new Date(); hoje.setHours(0,0,0,0);
            const diffDias = Math.ceil((dtVenc - hoje) / (1000 * 60 * 60 * 24));
            
            let statusBadge = 'badge-ok';
            if (diffDias < 0) statusBadge = 'badge-vencido';
            else if (diffDias <= 30) statusBadge = 'badge-afastado';

            vencStr = `<span class="badge ${statusBadge}">${formatDate(u.data_vencimento)}</span>`;
        }

        return `
            <tr>
                <td data-label="Funcionário" style="font-weight:600;">${u.funcionario_nome}</td>
                <td data-label="Item">${u.item}</td>
                <td data-label="Tamanho">${u.tamanho || '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Qtd">${u.quantidade || 1}</td>
                <td data-label="Entrega">${formatDate(u.data_entrega)}</td>
                <td data-label="Vencimento / Troca">${vencStr}</td>
                <td data-label="Estado"><span class="badge badge-${estBadgeClass}">${estText}</span></td>
                <td data-label="Motivo">${u.motivo || '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Ações" style="white-space:nowrap;">
                    <button class="btn-icon" onclick="editarUniforme('${u.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                    <button class="btn-icon danger" onclick="deletarRegistro('uniforme','${u.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
                </td>
            </tr>`;
    }).join('');

    renderPagination('uniforme-pagination', 'uniforme-page-info', page, total, list.length, 'renderUniformes');
    lucide.createIcons();
}

// ============================================================
//  RENDER: BENEFÍCIOS
// ============================================================

function renderBeneficios() {
    const search = (document.getElementById('benef-search')?.value || '').toLowerCase();
    const filterTipo = document.getElementById('benef-filter-tipo')?.value || '';
    const filterAtivo = document.getElementById('benef-filter-ativo')?.value || '';

    let list = dpBeneficios.filter(b => {
        if (search && !b.funcionario_nome.toLowerCase().includes(search)) return false;
        if (filterTipo && b.tipo !== filterTipo) return false;
        if (filterAtivo !== '' && String(b.ativo) !== filterAtivo) return false;
        return true;
    });

    list = semanticSort(list, sorts.beneficios);
    const { page, total } = paginate('beneficios', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('benef-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="table-empty"><i data-lucide="credit-card" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum benefício encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(b => `
        <tr>
            <td data-label="Funcionário" style="font-weight:600;">${b.funcionario_nome}</td>
            <td data-label="Benefício"><span class="badge badge-purple">${labelBeneficioTipo(b.tipo)}</span></td>
            <td data-label="Valor Empresa">${b.valor ? 'R$ ' + parseFloat(b.valor).toLocaleString('pt-BR', {minimumFractionDigits:2}) : '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Desconto Func.">${b.valor_desconto_func ? 'R$ ' + parseFloat(b.valor_desconto_func).toLocaleString('pt-BR', {minimumFractionDigits:2}) : '<span style="color:var(--text-muted)">R$ 0,00</span>'}</td>
            <td data-label="Operadora">${b.operadora || '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Início">${formatDate(b.data_inicio)}</td>
            <td data-label="Status"><span class="badge ${b.ativo ? 'badge-ativo' : 'badge-desligado'}">${b.ativo ? 'Ativo' : 'Inativo'}</span></td>
            <td data-label="Ações" style="white-space:nowrap;">
                <button class="btn-icon" onclick="editarBeneficio('${b.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                <button class="btn-icon danger" onclick="deletarRegistro('beneficio','${b.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
            </td>
        </tr>`).join('');

    renderPagination('benef-pagination', 'benef-page-info', page, total, list.length, 'renderBeneficios');
    lucide.createIcons();
}

// ============================================================
//  RENDER: CONTRATOS
// ============================================================

function renderContratos() {
    const search = (document.getElementById('contr-search')?.value || '').toLowerCase();
    const filterStatus = document.getElementById('contr-filter-status')?.value || '';

    let list = dpContratos.filter(c => {
        if (search && !c.funcionario_nome.toLowerCase().includes(search)) return false;
        if (filterStatus && c.status_45 !== filterStatus && c.status_90 !== filterStatus) return false;
        return true;
    });

    list = semanticSort(list, sorts.contratos);
    const { page, total } = paginate('contratos', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const hoje = new Date(); hoje.setHours(0,0,0,0);
    const tbody = document.getElementById('contr-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="table-empty"><i data-lucide="file-text" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum contrato encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    const statusBadge = (s) => {
        const map = { PENDENTE: 'pendente', APROVADO: 'ok', REPROVADO: 'vencido', PRORROGADO: 'afastado', EFETIVADO: 'ativo' };
        return `<span class="badge badge-${map[s]||'info'}">${s}</span>`;
    };
    const resultBadge = (r) => {
        if (!r) return '<span style="color:var(--text-muted)">—</span>';
        return r === 'EFETIVADO' ? '<span class="badge badge-ativo">Efetivado</span>' : '<span class="badge badge-vencido">Desligado</span>';
    };

    tbody.innerHTML = slice.map(c => {
        const isAlert45 = c.data_fim_45 && new Date(c.data_fim_45 + 'T00:00:00') <= new Date(hoje.getTime() + 15*86400000) && c.status_45 === 'PENDENTE';
        const isAlert90 = c.data_fim_90 && new Date(c.data_fim_90 + 'T00:00:00') <= new Date(hoje.getTime() + 15*86400000) && c.status_90 === 'PENDENTE';
        return `
            <tr ${isAlert45||isAlert90 ? 'style="background:rgba(245,158,11,0.04);"' : ''}>
                <td data-label="Funcionário" style="font-weight:600;">${c.funcionario_nome}</td>
                <td data-label="Início">${formatDate(c.data_inicio)}</td>
                <td data-label="45 dias">${formatDate(c.data_fim_45)}${isAlert45?' ⚠️':''}</td>
                <td data-label="Status 45">${statusBadge(c.status_45)}</td>
                <td data-label="90 dias">${formatDate(c.data_fim_90)}${isAlert90?' ⚠️':''}</td>
                <td data-label="Status 90">${statusBadge(c.status_90)}</td>
                <td data-label="Resultado">${resultBadge(c.resultado_final)}</td>
                <td data-label="Ações" style="white-space:nowrap;">
                    <button class="btn-icon" onclick="editarContrato('${c.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                    <button class="btn-icon danger" onclick="deletarRegistro('contrato','${c.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
                </td>
            </tr>`;
    }).join('');

    renderPagination('contr-pagination', 'contr-page-info', page, total, list.length, 'renderContratos');
    lucide.createIcons();
}

// ============================================================
//  RENDER: CHECKLIST
// ============================================================

function renderChecklist() {
    const search = (document.getElementById('check-search')?.value || '').toLowerCase();
    const filterPeriodo = document.getElementById('check-filter-periodo')?.value || '';
    const filterRec = document.getElementById('check-filter-rec')?.value || '';

    let list = dpChecklist.filter(c => {
        if (search && !c.funcionario_nome.toLowerCase().includes(search)) return false;
        if (filterPeriodo && c.periodo !== filterPeriodo) return false;
        if (filterRec && c.recomendacao !== filterRec) return false;
        return true;
    });

    list = semanticSort(list, sorts.checklist);
    const { page, total } = paginate('checklist', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('check-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="table-empty"><i data-lucide="clipboard-check" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhuma avaliação encontrada</td></tr>`;
        lucide.createIcons(); return;
    }

    const recMap = { EFETIVADO: 'ativo', PRORROGAR: 'afastado', DESLIGAR: 'vencido' };
    tbody.innerHTML = slice.map(c => {
        const nota = c.nota_media ? parseFloat(c.nota_media).toFixed(1) : '—';
        return `
            <tr>
                <td data-label="Funcionário" style="font-weight:600;">${c.funcionario_nome}</td>
                <td data-label="Período"><span class="badge badge-info">${c.periodo === '45_DIAS' ? '45 dias' : '90 dias'}</span></td>
                <td data-label="Data">${formatDate(c.data_avaliacao)}</td>
                <td data-label="Avaliador">${c.avaliador || '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Nota" style="font-weight:700;color:${getNota(c.nota_media).color};">${nota} ⭐</td>
                <td data-label="Recomendação">${c.recomendacao ? `<span class="badge badge-${recMap[c.recomendacao]||'info'}">${c.recomendacao}</span>` : '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Assinaturas">
                    <span title="Funcionário">${c.assinatura_func ? '✅' : '⬜'}</span>
                    <span title="Gestor">${c.assinatura_gestor ? '✅' : '⬜'}</span>
                </td>
                <td data-label="Ações" style="white-space:nowrap;">
                    <button class="btn-icon" onclick="editarChecklist('${c.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                    <button class="btn-icon danger" onclick="deletarRegistro('checklist','${c.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
                </td>
            </tr>`;
    }).join('');

    renderPagination('check-pagination', 'check-page-info', page, total, list.length, 'renderChecklist');
    lucide.createIcons();
}

// ============================================================
//  RENDER: CATÁLOGO DE BENEFÍCIOS
// ============================================================

function renderBeneficiosCatalogo() {
    const search = (document.getElementById('benef-cat-search')?.value || '').toLowerCase();
    const filterAtivo = document.getElementById('benef-cat-filter-ativo')?.value || '';

    let list = dpBeneficiosCatalogo.filter(b => {
        const s = `${b.nome} ${b.operadora_padrao || ''} ${b.descricao || ''}`.toLowerCase();
        if (search && !s.includes(search)) return false;
        if (filterAtivo !== '' && String(b.ativo) !== filterAtivo) return false;
        return true;
    });

    list = semanticSort(list, sorts.beneficios_catalogo);
    const { page, total } = paginate('beneficios_catalogo', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('benef-cat-tbody');
    if (!tbody) return;

    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="table-empty"><i data-lucide="list-checks" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum benefício cadastrado no catálogo</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(b => `
        <tr>
            <td data-label="Nome do Benefício" style="font-weight:600;">${b.nome}</td>
            <td data-label="Valor Ref.">${b.valor_padrao ? 'R$ ' + parseFloat(b.valor_padrao).toLocaleString('pt-BR', {minimumFractionDigits:2}) : '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Desconto Ref.">${b.desconto_padrao_func ? 'R$ ' + parseFloat(b.desconto_padrao_func).toLocaleString('pt-BR', {minimumFractionDigits:2}) : '<span style="color:var(--text-muted)">R$ 0,00</span>'}</td>
            <td data-label="Operadora">${b.operadora_padrao || '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Status"><span class="badge ${b.ativo !== false ? 'badge-ativo' : 'badge-desligado'}">${b.ativo !== false ? 'Ativo' : 'Inativo'}</span></td>
            <td data-label="Ações" style="white-space:nowrap;">
                <button class="btn-icon" onclick="editarBeneficioCatalogo('${b.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                <button class="btn-icon danger" onclick="deletarRegistro('beneficio_catalogo','${b.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
            </td>
        </tr>`).join('');

    renderPagination('benef-cat-pagination', 'benef-cat-page-info', page, total, list.length, 'renderBeneficiosCatalogo');
    lucide.createIcons();
}

// ============================================================
//  RENDER: CARGOS
// ============================================================

function renderCargos() {
    const search = (document.getElementById('cargo-search')?.value || '').toLowerCase();
    const filterNivel = document.getElementById('cargo-filter-nivel')?.value || '';
    const filterAtivo = document.getElementById('cargo-filter-ativo')?.value || '';

    let list = dpCargos.filter(c => {
        const s = `${c.nome} ${c.cbo || ''} ${c.setor || ''}`.toLowerCase();
        if (search && !s.includes(search)) return false;
        if (filterNivel && c.nivel !== filterNivel) return false;
        if (filterAtivo !== '' && String(c.ativo) !== filterAtivo) return false;
        return true;
    });

    list = semanticSort(list, sorts.cargos);
    const { page, total } = paginate('cargos', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('cargo-tbody');
    if (!tbody) return;

    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="table-empty"><i data-lucide="briefcase" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum cargo encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(c => `
        <tr>
            <td data-label="Cargo" style="font-weight:600;">${c.nome}</td>
            <td data-label="CBO"><code style="font-family:'JetBrains Mono',monospace;font-size:0.8rem;">${c.cbo || '—'}</code></td>
            <td data-label="Nível"><span class="badge badge-purple">${c.nivel || '—'}</span></td>
            <td data-label="Salário Base">${c.salario_base ? 'R$ ' + parseFloat(c.salario_base).toLocaleString('pt-BR', {minimumFractionDigits:2}) : '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Faixa" style="font-size:0.82rem;color:var(--text-muted);">${c.salario_minimo && c.salario_maximo ? `R$ ${parseFloat(c.salario_minimo).toLocaleString('pt-BR',{minimumFractionDigits:0})} – R$ ${parseFloat(c.salario_maximo).toLocaleString('pt-BR',{minimumFractionDigits:0})}` : '—'}</td>
            <td data-label="C.H.">${c.carga_horaria || '—'}h</td>
            <td data-label="Status"><span class="badge ${c.ativo !== false ? 'badge-ativo' : 'badge-desligado'}">${c.ativo !== false ? 'Ativo' : 'Inativo'}</span></td>
            <td data-label="Ações" style="white-space:nowrap;">
                <button class="btn-icon" onclick="verCargo('${c.id}')" title="Detalhes"><i data-lucide="eye"></i></button>
                <button class="btn-icon" onclick="editarCargo('${c.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                <button class="btn-icon danger" onclick="deletarRegistro('cargo','${c.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
            </td>
        </tr>`).join('');

    renderPagination('cargo-pagination', 'cargo-page-info', page, total, list.length, 'renderCargos');
    lucide.createIcons();
}

// ============================================================
//  RENDER: SETORES / DEPARTAMENTOS
// ============================================================

function renderSetores() {
    const search = (document.getElementById('setor-search')?.value || '').toLowerCase();
    const filterAtivo = document.getElementById('setor-filter-ativo')?.value || '';

    let list = dpSetores.filter(s => {
        const text = `${s.nome} ${s.descricao || ''}`.toLowerCase();
        if (search && !text.includes(search)) return false;
        if (filterAtivo !== '' && String(s.ativo) !== filterAtivo) return false;
        return true;
    });

    list = semanticSort(list, sorts.setores);
    const { page, total } = paginate('setores', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('setor-tbody');
    if (!tbody) return;

    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" class="table-empty"><i data-lucide="building-2" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum setor/departamento encontrado</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(s => `
        <tr>
            <td data-label="Nome do Setor" style="font-weight:600;">${s.nome}</td>
            <td data-label="Descrição">${s.descricao || '<span style="color:var(--text-muted)">—</span>'}</td>
            <td data-label="Status"><span class="badge ${s.ativo !== false ? 'badge-ativo' : 'badge-desligado'}">${s.ativo !== false ? 'Ativo' : 'Inativo'}</span></td>
            <td data-label="Ações" style="white-space:nowrap;">
                <button class="btn-icon" onclick="editarSetor('${s.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                <button class="btn-icon danger" onclick="deletarRegistro('setor','${s.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
            </td>
        </tr>`).join('');

    renderPagination('setor-pagination', 'setor-page-info', page, total, list.length, 'renderSetores');
    lucide.createIcons();
}

function populateBeneficiosCatalogoSelect() {
    const sel = document.getElementById('benef-catalogo-id');
    if (!sel) return;
    const valAtual = sel.value;
    const ativos = dpBeneficiosCatalogo.filter(b => b.ativo !== false);
    sel.innerHTML = '<option value="">Selecione um benefício pré-cadastrado...</option>' +
        ativos.map(b => `<option value="${b.id}">${b.nome}</option>`).join('');
    sel.value = valAtual;
}

function aoSelecionarBeneficioCatalogo() {
    const catId = v('benef-catalogo-id');
    if (!catId) return;
    const item = dpBeneficiosCatalogo.find(b => b.id === catId);
    if (!item) return;

    if (item.nome) document.getElementById('benef-desc').value = item.nome;
    if (item.valor_padrao != null) document.getElementById('benef-valor').value = item.valor_padrao;
    if (item.desconto_padrao_func != null) document.getElementById('benef-desconto').value = item.desconto_padrao_func;
    if (item.operadora_padrao) document.getElementById('benef-operadora').value = item.operadora_padrao;
}

function obterEstadoFormulario(modal) {
    if (!modal) return '';
    const inputs = modal.querySelectorAll('input, select, textarea');
    let estado = {};
    inputs.forEach(i => {
        if (i.id) estado[i.id] = i.value;
    });
    return JSON.stringify(estado);
}

function abrirModalPadrao(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.add('open');
    // Salvar estado atual do formulário recém-aberto
    window._estadoInicialModal = obterEstadoFormulario(modal);
    // Focar no primeiro campo disponível (não-readonly)
    setTimeout(() => {
        const primeiro = modal.querySelector('input:not([readonly]):not([type="hidden"]), select:not([readonly]), textarea:not([readonly])');
        if (primeiro) primeiro.focus();
    }, 100);
}

function fecharModal(id, forcar = false) {
    const modal = document.getElementById(id);
    if (!modal) return;
    if (!forcar) {
        const estadoAtual = obterEstadoFormulario(modal);
        if (estadoAtual !== window._estadoInicialModal) {
            if (!confirm('Deseja fechar o formulário? Todas as alterações não salvas serão perdidas.')) {
                return;
            }
        }
    }
    modal.classList.remove('open');
}

function abrirNovoRegistroAbaAtiva() {
    // Achar aba principal ativa
    const activeTab = document.querySelector('.tabs-header > .tab-item.active');
    if (!activeTab) return;
    const tabId = activeTab.id.replace('tab-', '');

    if (tabId === 'epis') {
        const activeSub = document.querySelector('#view-epis .tab-item.active');
        if (activeSub) {
            const subId = activeSub.id.replace('sub-epis-', '');
            if (subId === 'epi') abrirModalEpi();
            if (subId === 'uniforme') abrirModalUniforme();
            if (subId === 'estoque') abrirModalEstoqueItem();
        }
    } else if (tabId === 'contratos') {
        const activeSub = document.querySelector('#view-contratos .tab-item.active');
        if (activeSub) {
            const subId = activeSub.id.replace('sub-contratos-', '');
            if (subId === 'exp') abrirModalContrato();
            if (subId === 'check') abrirModalChecklist();
        }
    } else if (tabId === 'cargos') {
        const activeSub = document.querySelector('#view-cargos .tab-item.active');
        if (activeSub) {
            const subId = activeSub.id.replace('sub-cargos-', '');
            if (subId === 'cargos') abrirModalCargo();
            if (subId === 'catalogo') abrirModalBeneficioCatalogo();
            if (subId === 'setores') abrirModalSetor();
        }
    } else {
        // Sem sub-abas
        const actions = {
            funcionarios: abrirModalFuncionario,
            aso: abrirModalAso,
            ferias: abrirModalFerias,
            ponto: abrirModalAtestado,
            beneficios: abrirModalBeneficio
        };
        if (actions[tabId]) actions[tabId]();
    }
}

function abrirModalBeneficioCatalogo() {
    editIds.beneficio_catalogo = null;
    document.getElementById('modal-benef-cat-title').textContent = 'Cadastrar Novo Benefício';
    ['benef-cat-nome','benef-cat-tipo-codigo','benef-cat-valor-padrao','benef-cat-desconto-padrao','benef-cat-operadora','benef-cat-desc'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    document.getElementById('benef-cat-ativo').value = 'true';
    abrirModalPadrao('modal-beneficio-catalogo');
    lucide.createIcons();
}

let pendingDpFuncPhotoFile = null;
let pendingDpFuncRemovePhoto = false;

function getDpInitials(nome) {
    const parts = String(nome || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'FN';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function isMissingDpPhotoColErr(err) {
    const msg = String(err?.message || '').toLowerCase();
    return err?.code === '42703' || err?.code === 'PGRST204' || msg.includes('foto_url') || msg.includes('foto_path');
}

function renderDpFuncPhotoPreview(func = null, localPreviewUrl = null) {
    const el = document.getElementById('dpFuncPhotoPreview');
    const remBtn = document.getElementById('btnRemoveDpFuncPhoto');
    if (!el) return;
    if (localPreviewUrl) {
        el.innerHTML = `<img src="${localPreviewUrl}" alt="Foto">`;
        if (remBtn) remBtn.style.display = 'inline-flex';
    } else if (!pendingDpFuncRemovePhoto && func?.foto_url) {
        el.innerHTML = `<img src="${String(func.foto_url).replace(/"/g, '&quot;')}" alt="Foto">`;
        if (remBtn) remBtn.style.display = 'inline-flex';
    } else {
        const nomeVal = document.getElementById('func-nome')?.value || func?.nome_completo || '';
        el.textContent = getDpInitials(nomeVal);
        if (remBtn) remBtn.style.display = 'none';
    }
}

window.handleDpFuncPhotoSelected = (event) => {
    const file = event?.target?.files?.[0];
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
        toast('Selecione apenas imagens JPG, PNG ou WEBP.', 'error');
        return;
    }
    if (file.size > 5 * 1024 * 1024) {
        toast('A foto deve ter no máximo 5 MB.', 'error');
        return;
    }
    pendingDpFuncPhotoFile = file;
    pendingDpFuncRemovePhoto = false;
    const reader = new FileReader();
    reader.onload = (ev) => renderDpFuncPhotoPreview(null, ev.target.result);
    reader.readAsDataURL(file);
};

window.removeDpFuncPhoto = () => {
    pendingDpFuncPhotoFile = null;
    pendingDpFuncRemovePhoto = true;
    const inp = document.getElementById('dpFuncPhotoInput');
    if (inp) inp.value = '';
    renderDpFuncPhotoPreview(null, null);
};

async function uploadDpFuncPhoto(funcId, file) {
    if (!funcId || !file) return null;
    if (!file.type || !file.type.startsWith('image/')) throw new Error('Envie apenas imagens JPG, PNG ou WEBP.');
    if (file.size > 5 * 1024 * 1024) throw new Error('A foto deve ter no máximo 5 MB.');

    const cleanName = String(file.name || 'foto.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `dp_funcionarios/${funcId}/${Date.now()}_${cleanName}`;
    const { error: upErr } = await sb.storage.from('veiculo-historico').upload(storagePath, file, { cacheControl: '3600', upsert: false });
    if (upErr) throw upErr;

    const { data: pubData } = sb.storage.from('veiculo-historico').getPublicUrl(storagePath);
    const foto_url = pubData?.publicUrl || '';
    const oldFunc = dpFuncionarios.find(x => x.id === funcId);
    const oldPath = oldFunc?.foto_path || null;

    const { error: dbErr } = await sb.from('dp_funcionarios').update({ foto_url, foto_path: storagePath }).eq('id', funcId);
    if (dbErr) {
        if (isMissingDpPhotoColErr(dbErr)) {
            throw new Error('Execute sql/65_fotos_dp_e_comercial_prestadores.sql no Supabase para salvar fotos de funcionários.');
        }
        throw dbErr;
    }
    if (oldPath && oldPath !== storagePath) {
        try { await sb.storage.from('veiculo-historico').remove([oldPath]); } catch {}
    }
    if (oldFunc) {
        oldFunc.foto_url = foto_url;
        oldFunc.foto_path = storagePath;
    }
    return { foto_url, foto_path: storagePath };
}

async function removeDpFuncPhotoFromDb(funcId) {
    const f = dpFuncionarios.find(x => x.id === funcId);
    if (!f) return;
    const oldPath = f.foto_path;
    const { error } = await sb.from('dp_funcionarios').update({ foto_url: null, foto_path: null }).eq('id', funcId);
    if (error && !isMissingDpPhotoColErr(error)) throw error;
    if (oldPath) {
        try { await sb.storage.from('veiculo-historico').remove([oldPath]); } catch {}
    }
    f.foto_url = null;
    f.foto_path = null;
}

window.handleDpFichaPhotoSelected = async (event) => {
    const file = event?.target?.files?.[0];
    if (!file || !fichaFuncId) return;
    try {
        await uploadDpFuncPhoto(fichaFuncId, file);
        if (event.target) event.target.value = '';
        await loadFuncionarios();
        renderFuncionarios();
        verFicha(fichaFuncId);
        toast('Foto atualizada!', 'success');
    } catch (err) {
        toast('Erro ao enviar foto: ' + (err.message || err), 'error');
    }
};

if (!window._dpPhotoPasteListener) {
    window._dpPhotoPasteListener = true;
    document.addEventListener('paste', async (e) => {
        const modalFuncOpen = document.getElementById('modal-funcionario')?.classList.contains('open');
        const modalFichaOpen = document.getElementById('modal-ficha')?.classList.contains('open');
        if (!modalFuncOpen && !modalFichaOpen) return;
        const items = e.clipboardData?.items;
        if (!items) return;
        for (const it of items) {
            if (it.type && it.type.startsWith('image/')) {
                const file = it.getAsFile();
                if (!file) continue;
                if (modalFichaOpen && !modalFuncOpen && fichaFuncId) {
                    try {
                        await uploadDpFuncPhoto(fichaFuncId, file);
                        await loadFuncionarios();
                        renderFuncionarios();
                        verFicha(fichaFuncId);
                        toast('Foto atualizada!', 'success');
                    } catch (err) {
                        toast('Erro ao colar foto: ' + (err.message || err), 'error');
                    }
                } else if (modalFuncOpen) {
                    pendingDpFuncPhotoFile = file;
                    pendingDpFuncRemovePhoto = false;
                    const reader = new FileReader();
                    reader.onload = (ev) => renderDpFuncPhotoPreview(null, ev.target.result);
                    reader.readAsDataURL(file);
                }
                break;
            }
        }
    });
}

function abrirModalFuncionario() {
    editIds.funcionario = null;
    pendingDpFuncPhotoFile = null;
    pendingDpFuncRemovePhoto = false;
    const phInp = document.getElementById('dpFuncPhotoInput');
    if (phInp) phInp.value = '';
    document.getElementById('modal-func-title').textContent = 'Novo Funcionário';
    document.getElementById('form-funcionario').reset();
    renderDpFuncPhotoPreview(null, null);
    document.querySelectorAll('#modal-funcionario .input-error').forEach(el => el.classList.remove('input-error'));
    document.getElementById('func-motivo-deslig-wrap').style.display = 'none';
    document.getElementById('func-data-demissao-wrap').style.display = 'none';
    abrirModalPadrao('modal-funcionario');
    lucide.createIcons();
}

function abrirModalAso() {
    editIds.aso = null;
    document.getElementById('modal-aso-title').textContent = 'Novo ASO';
    document.getElementById('aso-func-id').value = '';
    document.getElementById('aso-tipo').value = '';
    document.getElementById('aso-data').value = '';
    document.getElementById('aso-periodicidade').value = '';
    document.getElementById('aso-vencimento').value = '';
    document.getElementById('aso-resultado').value = 'APTO';
    document.getElementById('aso-medico').value = '';
    document.getElementById('aso-crm').value = '';
    document.getElementById('aso-clinica').value = '';
    document.getElementById('aso-exames').value = '';
    document.getElementById('aso-restricoes').value = '';
    document.getElementById('aso-obs').value = '';
    document.getElementById('aso-restricoes-wrap').style.display = 'none';
    // Resetar estado do campo vencimento
    const vencInput = document.getElementById('aso-vencimento');
    if (vencInput) { vencInput.readOnly = false; vencInput.style.opacity = ''; vencInput.style.cursor = ''; }
    const autoLabel = document.getElementById('aso-venc-auto-label');
    if (autoLabel) autoLabel.textContent = '';
    toggleAsoVencimento();
    abrirModalPadrao('modal-aso');
    lucide.createIcons();
}

function abrirModalFerias() {
    editIds.ferias = null;
    document.getElementById('modal-ferias-title').textContent = 'Registrar Férias';
    ['ferias-func-id','ferias-aq-ini','ferias-aq-fim','ferias-gozo-ini','ferias-gozo-fim',
     'ferias-dias','ferias-pgto','ferias-obs','ferias-valor'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    document.getElementById('ferias-status').value = 'AQUISITIVO';
    abrirModalPadrao('modal-ferias');
    lucide.createIcons();
}

function abrirModalAtestado() {
    editIds.atestado = null;
    document.getElementById('modal-atestado-title').textContent = 'Novo Atestado / Afastamento';
    ['atestado-func-id','atestado-tipo','atestado-inicio','atestado-fim','atestado-cid',
     'atestado-medico','atestado-crm','atestado-beneficio','atestado-pericia','atestado-retorno','atestado-obs'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    document.getElementById('atestado-dias').value = '';
    document.getElementById('atestado-status').value = 'ATIVO';
    abrirModalPadrao('modal-atestado');
    lucide.createIcons();
}

function abrirModalEpi() {
    editIds.epi = null;
    document.getElementById('modal-epi-title').textContent = 'Registrar Entrega de EPI';
    ['epi-func-id','epi-nome','epi-ca','epi-ca-venc','epi-fabricante','epi-venc-epi','epi-obs'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    const selectEst = document.getElementById('epi-estoque-id');
    if (selectEst) selectEst.value = '';
    document.getElementById('epi-qtd').value = '1';
    document.getElementById('epi-motivo').value = 'ADMISSIONAL';
    document.getElementById('epi-assinatura').value = 'false';
    abrirModalPadrao('modal-epi');
    lucide.createIcons();
}

function abrirModalUniforme() {
    editIds.uniforme = null;
    document.getElementById('modal-uniforme-title').textContent = 'Registrar Uniforme';
    ['unif-func-id','unif-item','unif-tamanho','unif-entrega','unif-validade-meses','unif-vencimento','unif-obs'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    const selectEst = document.getElementById('unif-estoque-id');
    if (selectEst) selectEst.value = '';
    document.getElementById('unif-qtd').value = '1';
    document.getElementById('unif-motivo').value = 'ADMISSIONAL';
    abrirModalPadrao('modal-uniforme');
    lucide.createIcons();
}

function abrirModalBeneficio() {
    editIds.beneficio = null;
    document.getElementById('modal-benef-title').textContent = 'Novo Benefício';
    ['benef-func-id','benef-tipo','benef-desc','benef-operadora','benef-cartao','benef-inicio','benef-fim','benef-obs'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    document.getElementById('benef-valor').value = '';
    document.getElementById('benef-desconto').value = '';
    document.getElementById('benef-ativo').value = 'true';
    abrirModalPadrao('modal-beneficio');
    lucide.createIcons();
}

function abrirModalContrato() {
    editIds.contrato = null;
    document.getElementById('modal-contr-title').textContent = 'Novo Contrato de Experiência';
    ['contr-func-id','contr-inicio','contr-fim45','contr-fim90','contr-data45','contr-aval45',
     'contr-avaliacao45','contr-data90','contr-aval90','contr-avaliacao90','contr-data-efetivacao','contr-obs'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    document.getElementById('contr-status45').value = 'PENDENTE';
    document.getElementById('contr-status90').value = 'PENDENTE';
    document.getElementById('contr-resultado').value = '';
    abrirModalPadrao('modal-contrato');
    lucide.createIcons();
}

function abrirModalChecklist() {
    editIds.checklist = null;
    document.getElementById('modal-check-title').textContent = 'Avaliação de Experiência';
    ['check-func-id','check-avaliador','check-comentarios'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    document.getElementById('check-data').value = new Date().toISOString().split('T')[0];
    document.getElementById('check-periodo').value = '45_DIAS';
    document.getElementById('check-recomendacao').value = '';
    document.getElementById('check-assin-func').value = 'false';
    document.getElementById('check-assin-gestor').value = 'false';
    // Reset star scores
    CHECKLIST_CRITERIOS.forEach(c => setStarValue(c.key, 0));
    document.getElementById('nota-total-box').style.display = 'none';
    abrirModalPadrao('modal-checklist');
    lucide.createIcons();
}

function abrirModalCargo() {
    editIds.cargo = null;
    document.getElementById('modal-cargo-title').textContent = 'Novo Cargo';
    ['cargo-nome','cargo-cbo','cargo-descricao','cargo-responsabilidades','cargo-requisitos','cargo-beneficios'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    document.getElementById('cargo-ch').value = '220';
    document.getElementById('cargo-salario-base').value = '';
    document.getElementById('cargo-salario-min').value = '';
    document.getElementById('cargo-salario-max').value = '';
    document.getElementById('cargo-nivel').value = '';
    document.getElementById('cargo-ativo').value = 'true';
    abrirModalPadrao('modal-cargo');
    lucide.createIcons();
}

// ============================================================
//  EDITAR (carregar dados no modal)
// ============================================================

function editarFuncionario(id) {
    const f = dpFuncionarios.find(x => x.id === id);
    if (!f) return;
    document.querySelectorAll('#modal-funcionario .input-error').forEach(el => el.classList.remove('input-error'));
    editIds.funcionario = id;
    document.getElementById('modal-func-title').textContent = 'Editar Funcionário';
    const fields = {
        'func-nome': f.nome_completo, 'func-cpf': maskCpf(f.cpf), 'func-rg': maskRg(f.rg),
        'func-rg-orgao': f.rg_orgao_emissor, 'func-nascimento': f.data_nascimento,
        'func-sexo': f.sexo, 'func-estado-civil': f.estado_civil, 'func-escolaridade': f.escolaridade,
        'func-mae': f.nome_mae, 'func-pai': f.nome_pai, 'func-naturalidade': f.naturalidade,
        'func-celular': maskTelefoneDinamico(f.celular), 'func-telefone': maskTelefoneDinamico(f.telefone), 'func-email': f.email,
        'func-cep': maskCep(f.cep), 'func-logradouro': f.logradouro, 'func-numero': f.numero,
        'func-complemento': f.complemento, 'func-bairro': f.bairro, 'func-cidade': f.cidade,
        'func-uf': f.uf, 'func-emerg-nome': f.emergencia_nome, 'func-emerg-tel': maskTelefoneDinamico(f.emergencia_telefone),
        'func-emerg-parent': f.emergencia_parentesco, 'func-matricula': f.matricula,
        'func-cargo-id': f.cargo_id, 'func-setor': f.setor, 'func-admissao': f.data_admissao,
        'func-tipo-contrato': f.tipo_contrato, 'func-turno': f.turno,
        'func-horario-de': f.horario_de, 'func-horario-ate': f.horario_ate,
        'func-salario': f.salario,
        'func-status': f.status, 'func-motivo-deslig': f.motivo_desligamento, 'func-demissao': f.data_demissao,
        'func-pis': maskPis(f.pis_pasep), 'func-ctps-num': f.ctps_numero, 'func-ctps-serie': f.ctps_serie,
        'func-ctps-uf': f.ctps_uf, 'func-ctps-data': f.ctps_data_emissao,
        'func-certidao-tipo': f.tipo_certidao, 'func-certidao-livro': f.certidao_livro,
        'func-certidao-folha': f.certidao_folha, 'func-certidao-termo': f.certidao_termo,
        'func-banco': f.banco, 'func-agencia': f.agencia, 'func-conta': f.conta,
        'func-tipo-conta': f.tipo_conta, 'func-pix': f.chave_pix, 'func-obs': f.observacoes,
    };
    Object.entries(fields).forEach(([id, val]) => {
        const el = document.getElementById(id);
        if (el && val != null) el.value = val;
    });
    const isDesligado = f.status === 'DESLIGADO';
    document.getElementById('func-motivo-deslig-wrap').style.display = isDesligado ? 'flex' : 'none';
    document.getElementById('func-data-demissao-wrap').style.display = isDesligado ? 'flex' : 'none';
    pendingDpFuncPhotoFile = null;
    pendingDpFuncRemovePhoto = false;
    const phInp = document.getElementById('dpFuncPhotoInput');
    if (phInp) phInp.value = '';
    renderDpFuncPhotoPreview(f, null);
    abrirModalPadrao('modal-funcionario');
    lucide.createIcons();
}

function editarAso(id) {
    const a = dpAsos.find(x => x.id === id);
    if (!a) return;
    editIds.aso = id;
    document.getElementById('modal-aso-title').textContent = 'Editar ASO';
    // Carregar periodicidade ANTES do vencimento para o cálculo de estado funcionar
    const fields = {
        'aso-func-id': a.funcionario_id, 'aso-tipo': a.tipo, 'aso-data': a.data_exame,
        'aso-periodicidade': a.periodicidade_meses,
        'aso-resultado': a.resultado, 'aso-medico': a.medico_nome, 'aso-crm': a.medico_crm,
        'aso-clinica': a.clinica, 'aso-exames': a.exames_realizados,
        'aso-restricoes': a.restricoes, 'aso-obs': a.observacoes,
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    // Carregar vencimento e ativar cálculo auto se houver periodicidade
    if (a.data_vencimento) document.getElementById('aso-vencimento').value = a.data_vencimento;
    calcularVencimentoAso(); // define readonly e label conforme periodicidade salva
    toggleAsoVencimento();
    document.getElementById('aso-restricoes-wrap').style.display = a.resultado === 'APTO_COM_RESTRICOES' ? 'flex' : 'none';
    abrirModalPadrao('modal-aso');
    lucide.createIcons();
}

function editarFerias(id) {
    const f = dpFerias.find(x => x.id === id);
    if (!f) return;
    editIds.ferias = id;
    document.getElementById('modal-ferias-title').textContent = 'Editar Férias';
    const fields = {
        'ferias-func-id': f.funcionario_id, 'ferias-aq-ini': f.periodo_aq_inicio, 'ferias-aq-fim': f.periodo_aq_fim,
        'ferias-gozo-ini': f.data_inicio_gozo, 'ferias-gozo-fim': f.data_fim_gozo,
        'ferias-dias': f.dias_gozados, 'ferias-parcela': f.parcela_numero, 'ferias-abono': f.abono_pecuniario,
        'ferias-13': f.adiantamento_13, 'ferias-status': f.status,
        'ferias-pgto': f.data_pagamento, 'ferias-valor': f.valor_pago, 'ferias-obs': f.observacoes,
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    abrirModalPadrao('modal-ferias');
    lucide.createIcons();
}

function editarAtestado(id) {
    const a = dpAtestados.find(x => x.id === id);
    if (!a) return;
    editIds.atestado = id;
    document.getElementById('modal-atestado-title').textContent = 'Editar Atestado';
    const fields = {
        'atestado-func-id': a.funcionario_id, 'atestado-tipo': a.tipo,
        'atestado-inicio': a.data_inicio, 'atestado-fim': a.data_fim, 'atestado-dias': a.dias,
        'atestado-cid': a.cid, 'atestado-medico': a.medico_nome, 'atestado-crm': a.medico_crm,
        'atestado-beneficio': a.numero_beneficio, 'atestado-pericia': a.data_pericia,
        'atestado-status': a.status, 'atestado-retorno': a.retorno_efetivo, 'atestado-obs': a.observacoes,
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    abrirModalPadrao('modal-atestado');
    lucide.createIcons();
}

function editarEpi(id) {
    const e = dpEpis.find(x => x.id === id);
    if (!e) return;
    editIds.epi = id;
    document.getElementById('modal-epi-title').textContent = 'Editar EPI';
    const fields = {
        'epi-func-id': e.funcionario_id, 'epi-nome': e.nome_epi, 'epi-ca': e.ca_numero,
        'epi-ca-venc': e.ca_vencimento, 'epi-fabricante': e.fabricante, 'epi-qtd': e.quantidade,
        'epi-entrega': e.data_entrega, 'epi-venc-epi': e.data_vencimento_epi,
        'epi-motivo': e.motivo, 'epi-assinatura': e.assinatura_recebido, 'epi-obs': e.observacoes,
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    
    // Vincular item do estoque correspondente
    const matchingStock = dpEstoqueItens.find(i => i.tipo === 'EPI' && i.nome === e.nome_epi);
    const selectEst = document.getElementById('epi-estoque-id');
    if (selectEst) selectEst.value = matchingStock ? matchingStock.id : '';

    abrirModalPadrao('modal-epi');
    lucide.createIcons();
}

function editarUniforme(id) {
    const u = dpUniformes.find(x => x.id === id);
    if (!u) return;
    editIds.uniforme = id;
    document.getElementById('modal-uniforme-title').textContent = 'Editar Uniforme';
    const fields = {
        'unif-func-id': u.funcionario_id, 'unif-item': u.item, 'unif-tamanho': u.tamanho,
        'unif-qtd': u.quantidade, 'unif-entrega': u.data_entrega,
        'unif-validade-meses': u.validade_meses, 'unif-vencimento': u.data_vencimento,
        'unif-estado': u.estado, 'unif-motivo': u.motivo, 'unif-obs': u.observacoes,
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    
    // Vincular item do estoque correspondente
    const matchingStock = dpEstoqueItens.find(i => i.tipo === 'UNIFORME' && i.nome === u.item && i.tamanho === u.tamanho);
    const selectEst = document.getElementById('unif-estoque-id');
    if (selectEst) selectEst.value = matchingStock ? matchingStock.id : '';

    abrirModalPadrao('modal-uniforme');
    lucide.createIcons();
}

function editarBeneficioCatalogo(id) {
    const b = dpBeneficiosCatalogo.find(x => x.id === id);
    if (!b) return;
    editIds.beneficio_catalogo = id;
    document.getElementById('modal-benef-cat-title').textContent = 'Editar Benefício do Catálogo';
    const fields = {
        'benef-cat-nome': b.nome,
        'benef-cat-valor-padrao': b.valor_padrao, 'benef-cat-desconto-padrao': b.desconto_padrao_func,
        'benef-cat-operadora': b.operadora_padrao, 'benef-cat-desc': b.descricao,
        'benef-cat-ativo': b.ativo !== false ? 'true' : 'false'
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    abrirModalPadrao('modal-beneficio-catalogo');
    lucide.createIcons();
}

function editarBeneficio(id) {
    const b = dpBeneficios.find(x => x.id === id);
    if (!b) return;
    editIds.beneficio = id;
    document.getElementById('modal-benef-title').textContent = 'Editar Benefício do Funcionário';
    const fields = {
        'benef-func-id': b.funcionario_id, 'benef-catalogo-id': b.beneficio_catalogo_id || '',
        'benef-tipo': b.tipo, 'benef-desc': b.descricao,
        'benef-valor': b.valor, 'benef-desconto': b.valor_desconto_func,
        'benef-operadora': b.operadora, 'benef-cartao': b.numero_cartao,
        'benef-inicio': b.data_inicio, 'benef-fim': b.data_fim, 'benef-ativo': b.ativo, 'benef-obs': b.observacoes,
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    abrirModalPadrao('modal-beneficio');
    lucide.createIcons();
}

async function salvarBeneficioCatalogo() {
    const nome = v('benef-cat-nome');
    if (!nome) { toast('Preencha o nome do benefício.', 'error'); return; }

    const payload = {
        empresa_id: empresaId,
        nome,
        valor_padrao: parseFloatOrNull('benef-cat-valor-padrao'),
        desconto_padrao_func: parseFloatOrNull('benef-cat-desconto-padrao'),
        operadora_padrao: v('benef-cat-operadora'),
        descricao: v('benef-cat-desc'),
        ativo: v('benef-cat-ativo') === 'true',
        updated_at: new Date().toISOString(),
    };
    await crudSave('dp_beneficios_catalogo', 'beneficio_catalogo', payload, loadBeneficiosCatalogo, renderBeneficiosCatalogo);
}

async function salvarBeneficio() {
    const funcId = v('benef-func-id');
    const inicio = v('benef-inicio');
    if (!funcId || !inicio) { toast('Preencha o funcionário e a data de início.', 'error'); return; }

    const payload = {
        empresa_id: empresaId, funcionario_id: funcId,
        beneficio_catalogo_id: v('benef-catalogo-id') || null,
        tipo: 'BENEFICIO', descricao: v('benef-desc'),
        valor: parseFloatOrNull('benef-valor'), valor_desconto_func: parseFloatOrNull('benef-desconto'),
        operadora: v('benef-operadora'), numero_cartao: v('benef-cartao'),
        data_inicio: inicio, data_fim: v('benef-fim') || null,
        ativo: v('benef-ativo') === 'true', observacoes: v('benef-obs'),
        updated_at: new Date().toISOString(),
    };
    await crudSave('dp_beneficios', 'beneficio', payload, loadBeneficios, renderBeneficios);
}

function editarContrato(id) {
    const c = dpContratos.find(x => x.id === id);
    if (!c) return;
    editIds.contrato = id;
    document.getElementById('modal-contr-title').textContent = 'Editar Contrato de Experiência';
    const fields = {
        'contr-func-id': c.funcionario_id, 'contr-inicio': c.data_inicio,
        'contr-fim45': c.data_fim_45, 'contr-fim90': c.data_fim_90,
        'contr-status45': c.status_45, 'contr-data45': c.data_avaliacao_45,
        'contr-aval45': c.avaliador_45, 'contr-avaliacao45': c.avaliacao_45,
        'contr-status90': c.status_90, 'contr-data90': c.data_avaliacao_90,
        'contr-aval90': c.avaliador_90, 'contr-avaliacao90': c.avaliacao_90,
        'contr-resultado': c.resultado_final, 'contr-data-efetivacao': c.data_efetivacao, 'contr-obs': c.observacoes,
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    abrirModalPadrao('modal-contrato');
    lucide.createIcons();
}

function editarChecklist(id) {
    const c = dpChecklist.find(x => x.id === id);
    if (!c) return;
    editIds.checklist = id;
    document.getElementById('modal-check-title').textContent = 'Editar Avaliação';
    const fields = {
        'check-func-id': c.funcionario_id, 'check-periodo': c.periodo,
        'check-data': c.data_avaliacao, 'check-avaliador': c.avaliador,
        'check-recomendacao': c.recomendacao, 'check-assin-func': c.assinatura_func,
        'check-assin-gestor': c.assinatura_gestor, 'check-comentarios': c.comentarios,
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    CHECKLIST_CRITERIOS.forEach(cr => setStarValue(cr.key, c[cr.key] || 0));
    calcularNotaMedia();
    abrirModalPadrao('modal-checklist');
    lucide.createIcons();
}

function editarCargo(id) {
    const c = dpCargos.find(x => x.id === id);
    if (!c) return;
    editIds.cargo = id;
    document.getElementById('modal-cargo-title').textContent = 'Editar Cargo';
    const fields = {
        'cargo-nome': c.nome, 'cargo-cbo': c.cbo, 'cargo-nivel': c.nivel,
        'cargo-ch': c.carga_horaria, 'cargo-salario-base': c.salario_base,
        'cargo-salario-min': c.salario_minimo, 'cargo-salario-max': c.salario_maximo,
        'cargo-descricao': c.descricao, 'cargo-responsabilidades': c.responsabilidades,
        'cargo-requisitos': c.requisitos, 'cargo-beneficios': c.beneficios_padrao, 'cargo-ativo': c.ativo,
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    abrirModalPadrao('modal-cargo');
    lucide.createIcons();
}

function abrirModalSetor() {
    editIds.setor = null;
    document.getElementById('modal-setor-title').textContent = 'Novo Setor / Departamento';
    ['setor-nome','setor-descricao'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    document.getElementById('setor-ativo').value = 'true';
    abrirModalPadrao('modal-setor');
    lucide.createIcons();
}

function editarSetor(id) {
    const s = dpSetores.find(x => x.id === id);
    if (!s) return;
    editIds.setor = id;
    document.getElementById('modal-setor-title').textContent = 'Editar Setor / Departamento';
    const fields = {
        'setor-nome': s.nome, 'setor-descricao': s.descricao, 'setor-ativo': s.ativo !== false ? 'true' : 'false'
    };
    Object.entries(fields).forEach(([id, val]) => { const el = document.getElementById(id); if (el && val != null) el.value = val; });
    abrirModalPadrao('modal-setor');
    lucide.createIcons();
}

// ============================================================
//  FICHA DO FUNCIONÁRIO
// ============================================================

function verFicha(id) {
    const f = dpFuncionarios.find(x => x.id === id);
    if (!f) return;
    fichaFuncId = id;
    const cargo = dpCargos.find(c => c.id === f.cargo_id);
    const body = document.getElementById('ficha-body');
    const campo = (label, value) => `
        <div class="ficha-item">
            <span class="ficha-label">${label}</span>
            <span class="ficha-value">${value || '<span style="color:var(--text-muted)">Não informado</span>'}</span>
        </div>`;
    const sec = (title) => `<div class="ficha-section">${title}</div>`;

    body.innerHTML = `
        <!-- CABEÇALHO SUPERIOR (FOTO/NOME NA ESQUERDA | HISTÓRICO NA DIREITA) -->
        <div style="display:grid; grid-template-columns: 1.1fr 1fr; gap:1.5rem; align-items:stretch; padding:0 0 1.5rem; border-bottom:1px solid var(--border-color); margin-bottom:1.5rem;">
            
            <!-- BLOCÃO ESQUERDA: NOME, CARGO E STATUS -->
            <div style="display:flex; flex-direction:column; justify-content:center; gap:1rem; padding:1.25rem; background:rgba(45,158,107,0.06); border:1px solid rgba(45,158,107,0.18); border-radius:16px;">
                <div style="display:flex; align-items:center; gap:1.25rem;">
                    <div class="dp-ficha-avatar-btn"
                         onclick="document.getElementById('dpFichaPhotoInput').click()"
                         ondragover="event.preventDefault(); this.style.borderColor='#10b981';"
                         ondragleave="this.style.borderColor='';"
                         ondrop="event.preventDefault(); this.style.borderColor=''; if(event.dataTransfer.files[0]) handleDpFichaPhotoSelected({ target: { files: event.dataTransfer.files } });"
                         title="Clique, arraste ou cole (Ctrl+V) para alterar a foto">
                        ${f.foto_url ? `<img src="${String(f.foto_url).replace(/"/g, '&quot;')}" alt="">` : getDpInitials(f.nome_completo)}
                        <span class="dp-ficha-av-tip">${f.foto_url ? 'Trocar' : 'Foto'}</span>
                    </div>
                    <div>
                        <div style="font-size:1.35rem; font-weight:800; color:var(--text-main);">${f.nome_completo}</div>
                        <div style="color:var(--text-muted); font-size:0.88rem; margin-top:0.15rem;">
                            ${f.cargo_nome || 'Sem Cargo'} ${f.setor ? '• ' + f.setor : ''} ${f.matricula ? ' • Matrícula: ' + f.matricula : ''}
                        </div>
                        <span class="badge badge-${(f.status||'').toLowerCase().replace('_','')}" style="margin-top:0.5rem; font-size:0.75rem;">${labelStatus(f.status)}</span>
                    </div>
                </div>
            </div>

            <!-- BLOCÃO DIREITA: ÚLTIMAS ATIVIDADES NO TOPO -->
            <div style="display:flex; flex-direction:column; background:rgba(45,158,107,0.04); border:1px solid rgba(45,158,107,0.18); border-radius:16px; padding:1rem 1.25rem; max-height:210px;">
                <div style="font-size:0.82rem; font-weight:700; color:var(--primary); text-transform:uppercase; letter-spacing:0.05em; display:flex; align-items:center; justify-content:space-between; margin-bottom:0.75rem; border-bottom:1px solid rgba(45,158,107,0.15); padding-bottom:0.4rem;">
                    <span style="display:flex; align-items:center; gap:0.4rem;"><i data-lucide="history" style="width:16px; height:16px;"></i> Últimas Atividades</span>
                    <button class="btn btn-secondary btn-sm" onclick="abrirModalHistoricoAtividades('${f.id}')" style="font-size:0.72rem; padding:0.2rem 0.6rem; border-color:rgba(45,158,107,0.3); color:var(--primary);" title="Ver Histórico Completo">
                        <i data-lucide="external-link" style="width:12px; height:12px;"></i> Ver Tudo
                    </button>
                </div>
                ${(() => {
                    const atividades = [];

                    // 1. ASOs (Ciano / Teal)
                    dpAsos.filter(a => a.funcionario_id === id).forEach(a => {
                        atividades.push({
                            dataEvento: a.data_exame,
                            dataRegistro: a.created_at || a.updated_at || a.data_exame,
                            icone: 'stethoscope',
                            cor: '#06b6d4',
                            titulo: `Exame ASO (${a.tipo || 'Ocupacional'})`,
                            detalhe: `Resultado: <b>${a.resultado || 'APTO'}</b> ${a.data_vencimento ? '• Venc: ' + formatDate(a.data_vencimento) : ''}`
                        });
                    });

                    // 2. Férias (Âmbar / Laranja)
                    dpFerias.filter(fr => fr.funcionario_id === id).forEach(fr => {
                        atividades.push({
                            dataEvento: fr.data_inicio_gozo,
                            dataRegistro: fr.created_at || fr.updated_at || fr.data_inicio_gozo,
                            icone: 'umbrella',
                            cor: '#f59e0b',
                            titulo: `Férias (${fr.dias_gozados || '?'} dias)`,
                            detalhe: `Período: ${formatDate(fr.data_inicio_gozo)} a ${formatDate(fr.data_fim_gozo)} • Status: <b>${fr.status || 'PROGRAMADA'}</b>`
                        });
                    });

                    // 3. Atestados / Afastamentos (Vermelho / Coral)
                    dpAtestados.filter(at => at.funcionario_id === id).forEach(at => {
                        atividades.push({
                            dataEvento: at.data_inicio,
                            dataRegistro: at.created_at || at.updated_at || at.data_inicio,
                            icone: 'file-heart',
                            cor: '#ef4444',
                            titulo: `Atestado / Afastamento (${at.tipo || 'Médico'})`,
                            detalhe: `${at.dias ? at.dias + ' dia(s)' : ''} ${at.cid ? '• CID: ' + at.cid : ''} • Início: ${formatDate(at.data_inicio)}`
                        });
                    });

                    // 4. Entrega de EPI (Roxo Violeta)
                    dpEpis.filter(ep => ep.funcionario_id === id).forEach(ep => {
                        atividades.push({
                            dataEvento: ep.data_entrega,
                            dataRegistro: ep.created_at || ep.updated_at || ep.data_entrega,
                            icone: 'hard-hat',
                            cor: '#a855f7',
                            titulo: `Entrega de EPI: ${ep.nome_epi}`,
                            detalhe: `Qtd: ${ep.quantidade || 1} ${ep.ca_numero ? '• CA: ' + ep.ca_numero : ''} • Motivo: ${ep.motivo || 'Admissional'}`
                        });
                    });

                    // 5. Entrega de Uniforme (Rosa Choque / Magenta)
                    dpUniformes.filter(u => u.funcionario_id === id).forEach(u => {
                        atividades.push({
                            dataEvento: u.data_entrega,
                            dataRegistro: u.created_at || u.updated_at || u.data_entrega,
                            icone: 'shirt',
                            cor: '#ec4899',
                            titulo: `Entrega de Uniforme: ${u.item}`,
                            detalhe: `Qtd: ${u.quantidade || 1} ${u.tamanho ? '• Tam: ' + u.tamanho : ''} • Estado: ${u.estado || 'NOVO'}`
                        });
                    });

                    // 6. Benefícios (Azul Elétrico)
                    dpBeneficios.filter(b => b.funcionario_id === id).forEach(b => {
                        atividades.push({
                            dataEvento: b.data_inicio,
                            dataRegistro: b.created_at || b.updated_at || b.data_inicio,
                            icone: 'credit-card',
                            cor: '#3b82f6',
                            titulo: `Benefício: ${b.descricao || b.tipo}`,
                            detalhe: `Início: ${formatDate(b.data_inicio)} • Valor: R$ ${b.valor || '0,00'} ${b.operadora ? '• Operadora: ' + b.operadora : ''}`
                        });
                    });

                    // 7. Contratos / Checklist (Verde Esmeralda)
                    dpContratos.filter(c => c.funcionario_id === id).forEach(c => {
                        atividades.push({
                            dataEvento: c.data_inicio,
                            dataRegistro: c.created_at || c.updated_at || c.data_inicio,
                            icone: 'file-text',
                            cor: '#10b981',
                            titulo: `Contrato de Experiência`,
                            detalhe: `Admissão: ${formatDate(c.data_inicio)} • Status 45d: ${c.status_45 || 'PENDENTE'} • Status 90d: ${c.status_90 || 'PENDENTE'}`
                        });
                    });

                    // Ordenar por data da AÇÃO/CRIAÇÃO do registro (mais recente para mais antiga)
                    atividades.sort((a, b) => {
                        const dtA = a.dataRegistro ? new Date(a.dataRegistro).getTime() : 0;
                        const dtB = b.dataRegistro ? new Date(b.dataRegistro).getTime() : 0;
                        return dtB - dtA;
                    });

                    if (atividades.length === 0) {
                        return `<div style="text-align:center; color:var(--text-muted); padding:1rem; font-size:0.8rem;">
                            Nenhuma atividade registrada até o momento.
                        </div>`;
                    }

                    return `<div style="display:flex; flex-direction:column; gap:0.45rem; overflow-y:auto; padding-right:0.2rem;">` +
                        atividades.map(act => `
                            <div style="display:flex; align-items:center; gap:0.6rem; padding:0.45rem 0.65rem; background:rgba(255,255,255,0.03); border:1px solid rgba(45,158,107,0.12); border-radius:8px;">
                                <div style="width:26px; height:26px; border-radius:6px; background:${act.cor}1f; border:1px solid ${act.cor}40; display:flex; align-items:center; justify-content:center; flex-shrink:0; color:${act.cor};">
                                    <i data-lucide="${act.icone}" style="width:14px; height:14px;"></i>
                                </div>
                                <div style="flex:1; min-width:0;">
                                    <div style="font-size:0.8rem; font-weight:600; color:var(--text-main); text-overflow:ellipsis; overflow:hidden; white-space:nowrap;">${act.titulo}</div>
                                    <div style="font-size:0.72rem; color:var(--text-muted); text-overflow:ellipsis; overflow:hidden; white-space:nowrap;">${act.detalhe}</div>
                                </div>
                                <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted); white-space:nowrap;">
                                    ${formatDate(act.dataEvento || act.dataRegistro)}
                                </div>
                            </div>
                        `).join('') +
                    `</div>`;
                })()}
            </div>
        </div>

        <!-- DADOS CADASTRAIS ORIGINAIS EM LAYOUT GRID DE NAVEGAÇÃO COMPLETA -->
        <div class="ficha-grid">
            ${sec('📋 Dados Pessoais')}
            ${campo('CPF', f.cpf)}
            ${campo('RG', f.rg ? f.rg + (f.rg_orgao_emissor ? ' / ' + f.rg_orgao_emissor : '') : null)}
            ${campo('Nascimento', formatDate(f.data_nascimento))}
            ${campo('Sexo', f.sexo === 'M' ? 'Masculino' : f.sexo === 'F' ? 'Feminino' : f.sexo)}
            ${campo('Estado Civil', f.estado_civil)}
            ${campo('Naturalidade', f.naturalidade)}
            ${campo('Escolaridade', f.escolaridade)}
            ${campo('Nome da Mãe', f.nome_mae)}
            ${campo('Nome do Pai', f.nome_pai)}

            ${sec('📞 Contato')}
            ${campo('Celular', f.celular)}
            ${campo('Telefone', f.telefone)}
            ${campo('E-mail', f.email)}
            ${campo('Endereço', [f.logradouro, f.numero, f.complemento, f.bairro, f.cidade, f.uf].filter(Boolean).join(', '))}
            ${campo('Emergência', f.emergencia_nome ? `${f.emergencia_nome} (${f.emergencia_parentesco || ''}) — ${f.emergencia_telefone || ''}` : null)}

            ${sec('💼 Dados Trabalhistas')}
            ${campo('Matrícula', f.matricula)}
            ${campo('Cargo', f.cargo_nome || (cargo?.nome))}
            ${campo('Setor', f.setor)}
            ${campo('Admissão', formatDate(f.data_admissao))}
            ${campo('Tipo Contrato', f.tipo_contrato)}
            ${campo('Turno', f.turno)}
            ${campo('Horário Trabalhista', (f.horario_de || f.horario_ate) ? `${f.horario_de || '--:--'} às ${f.horario_ate || '--:--'}` : null)}
            ${campo('Salário', f.salario ? 'R$ ' + parseFloat(f.salario).toLocaleString('pt-BR', {minimumFractionDigits:2}) : null)}
            ${f.data_demissao ? campo('Demissão', formatDate(f.data_demissao)) : ''}

            ${sec('📄 Documentos')}
            ${campo('PIS/PASEP', f.pis_pasep)}
            ${campo('CTPS', f.ctps_numero ? `${f.ctps_numero} / Série ${f.ctps_serie} / ${f.ctps_uf}` : null)}
            ${campo('Certidão', f.tipo_certidao ? `${f.tipo_certidao} (Livro: ${f.certidao_livro || '-'}, Folha: ${f.certidao_folha || '-'}, Termo: ${f.certidao_termo || '-'})` : null)}

            ${sec('🏦 Dados Bancários')}
            ${campo('Banco', f.banco)}
            ${campo('Agência / Conta', f.agencia ? `${f.agencia} / ${f.conta} (${f.tipo_conta || ''})` : null)}
            ${campo('Chave PIX', f.chave_pix)}

            ${f.observacoes ? `${sec('📝 Observações')}<div class="ficha-item" style="grid-column:1/-1;"><span class="ficha-value">${f.observacoes}</span></div>` : ''}
        </div>`;

    document.getElementById('modal-ficha').classList.add('open');
    lucide.createIcons();
}

function editarFuncionarioDaFicha() {
    fecharModal('modal-ficha');
    if (fichaFuncId) editarFuncionario(fichaFuncId);
}

function verCargo(id) {
    const c = dpCargos.find(x => x.id === id);
    if (!c) return;
    const funcsNoCargo = dpFuncionarios.filter(f => f.cargo_id === id && f.status !== 'DESLIGADO').length;
    toast(`Cargo "${c.nome}" — ${funcsNoCargo} funcionário(s) neste cargo`, 'info');
}

// Global para guardar lista do histórico do funcionário atualmente em visualização
let histAtividadesFuncionarioAtual = [];

function abrirModalHistoricoAtividades(funcId) {
    const f = dpFuncionarios.find(x => x.id === funcId);
    if (!f) return;

    document.getElementById('modal-hist-title').textContent = `Histórico de Atividades — ${f.nome_completo}`;

    // Coletar TODAS as atividades vinculadas ao funcionário
    const atividades = [];

    // 1. ASOs (Ciano / Teal)
    dpAsos.filter(a => a.funcionario_id === funcId).forEach(a => {
        atividades.push({
            tipo: 'ASO', dataEvento: a.data_exame, dataRegistro: a.created_at || a.updated_at || a.data_exame, icone: 'stethoscope', cor: '#06b6d4',
            titulo: `Exame ASO (${a.tipo || 'Ocupacional'})`,
            detalhe: `Resultado: <b>${a.resultado || 'APTO'}</b> ${a.data_vencimento ? '• Venc: ' + formatDate(a.data_vencimento) : ''} ${a.medico_nome ? '• Médico: ' + a.medico_nome : ''} ${a.clinica ? '• Clínica: ' + a.clinica : ''}`
        });
    });

    // 2. Férias (Âmbar / Laranja)
    dpFerias.filter(fr => fr.funcionario_id === funcId).forEach(fr => {
        atividades.push({
            tipo: 'FERIAS', dataEvento: fr.data_inicio_gozo, dataRegistro: fr.created_at || fr.updated_at || fr.data_inicio_gozo, icone: 'umbrella', cor: '#f59e0b',
            titulo: `Férias (${fr.dias_gozados || '?'} dias)`,
            detalhe: `Período de Gozo: <b>${formatDate(fr.data_inicio_gozo)} até ${formatDate(fr.data_fim_gozo)}</b> • Status: <b>${fr.status || 'PROGRAMADA'}</b> ${fr.valor_pago ? '• Pago: R$ ' + parseFloat(fr.valor_pago).toLocaleString('pt-BR',{minimumFractionDigits:2}) : ''}`
        });
    });

    // 3. Atestados / Afastamentos (Vermelho / Coral)
    dpAtestados.filter(at => at.funcionario_id === funcId).forEach(at => {
        atividades.push({
            tipo: 'ATESTADO', dataEvento: at.data_inicio, dataRegistro: at.created_at || at.updated_at || at.data_inicio, icone: 'file-heart', cor: '#ef4444',
            titulo: `Atestado / Afastamento (${at.tipo || 'Médico'})`,
            detalhe: `Início: ${formatDate(at.data_inicio)} ${at.data_fim ? 'até ' + formatDate(at.data_fim) : ''} ${at.dias ? '(' + at.dias + ' dias)' : ''} ${at.cid ? '• CID: ' + at.cid : ''} ${at.medico_nome ? '• Dr(a): ' + at.medico_nome : ''}`
        });
    });

    // 4. EPIs (Roxo Violeta)
    dpEpis.filter(ep => ep.funcionario_id === funcId).forEach(ep => {
        atividades.push({
            tipo: 'EPI', dataEvento: ep.data_entrega, dataRegistro: ep.created_at || ep.updated_at || ep.data_entrega, icone: 'hard-hat', cor: '#a855f7',
            titulo: `Entrega de EPI: ${ep.nome_epi}`,
            detalhe: `Quantidade: ${ep.quantidade || 1} ${ep.ca_numero ? '• CA: ' + ep.ca_numero : ''} ${ep.fabricante ? '• Fabricante: ' + ep.fabricante : ''} • Motivo: ${ep.motivo || 'Admissional'}`
        });
    });

    // 5. Uniformes (Rosa Choque / Magenta)
    dpUniformes.filter(u => u.funcionario_id === funcId).forEach(u => {
        atividades.push({
            tipo: 'UNIFORME', dataEvento: u.data_entrega, dataRegistro: u.created_at || u.updated_at || u.data_entrega, icone: 'shirt', cor: '#ec4899',
            titulo: `Entrega de Uniforme: ${u.item}`,
            detalhe: `Quantidade: ${u.quantidade || 1} ${u.tamanho ? '• Tam: ' + u.tamanho : ''} • Estado: ${u.estado || 'NOVO'} • Motivo: ${u.motivo || 'Admissional'}`
        });
    });

    // 6. Benefícios (Azul Elétrico)
    dpBeneficios.filter(b => b.funcionario_id === funcId).forEach(b => {
        atividades.push({
            tipo: 'BENEFICIO', dataEvento: b.data_inicio, dataRegistro: b.created_at || b.updated_at || b.data_inicio, icone: 'credit-card', cor: '#3b82f6',
            titulo: `Benefício: ${b.descricao || b.tipo}`,
            detalhe: `Data Início: ${formatDate(b.data_inicio)} ${b.data_fim ? 'até ' + formatDate(b.data_fim) : ''} ${b.valor ? '• Valor: R$ ' + parseFloat(b.valor).toLocaleString('pt-BR',{minimumFractionDigits:2}) : ''} ${b.operadora ? '• Operadora: ' + b.operadora : ''}`
        });
    });

    // 7. Contratos (Verde Esmeralda)
    dpContratos.filter(c => c.funcionario_id === funcId).forEach(c => {
        atividades.push({
            tipo: 'CONTRATO', dataEvento: c.data_inicio, dataRegistro: c.created_at || c.updated_at || c.data_inicio, icone: 'file-text', cor: '#10b981',
            titulo: `Contrato de Experiência`,
            detalhe: `Admissão: ${formatDate(c.data_inicio)} • 45 dias: ${formatDate(c.data_fim_45)} (${c.status_45 || 'PENDENTE'}) • 90 dias: ${formatDate(c.data_fim_90)} (${c.status_90 || 'PENDENTE'})`
        });
    });

    // Ordenar rigorosamente pela data/hora em que a atividade FOI CRIADA (Decrescente)
    atividades.sort((a, b) => {
        const dtA = a.dataRegistro ? new Date(a.dataRegistro).getTime() : 0;
        const dtB = b.dataRegistro ? new Date(b.dataRegistro).getTime() : 0;
        return dtB - dtA;
    });
    histAtividadesFuncionarioAtual = atividades;

    // Resetar filtro de abas para "Todos"
    const tabs = document.querySelectorAll('#modal-historico-atividades .tabs-header .tab-item');
    tabs.forEach((tb, idx) => {
        if (idx === 0) tb.classList.add('active');
        else tb.classList.remove('active');
    });

    renderListaHistoricoModal('TODOS');
    abrirModalPadrao('modal-historico-atividades');
    lucide.createIcons();
}

function filtrarHistoricoModal(tipoFiltro, btnEl) {
    if (btnEl) {
        const tabs = btnEl.parentElement.querySelectorAll('.tab-item');
        tabs.forEach(t => t.classList.remove('active'));
        btnEl.classList.add('active');
    }
    renderListaHistoricoModal(tipoFiltro);
}

function renderListaHistoricoModal(tipoFiltro) {
    const container = document.getElementById('historico-atividades-lista');
    if (!container) return;

    let lista = histAtividadesFuncionarioAtual;
    if (tipoFiltro !== 'TODOS') {
        lista = lista.filter(item => item.tipo === tipoFiltro);
    }

    if (lista.length === 0) {
        container.innerHTML = `
            <div style="text-align:center; color:var(--text-muted); padding:3rem 1rem; font-size:0.9rem; background:rgba(255,255,255,0.02); border-radius:12px; border:1px solid var(--border-color);">
                <i data-lucide="inbox" style="display:block; margin:0 auto 0.5rem; width:36px; height:36px; opacity:0.5;"></i>
                Nenhum registro encontrado para esta categoria.
            </div>`;
        lucide.createIcons();
        return;
    }

    container.innerHTML = lista.map(act => `
        <div style="display:flex; align-items:start; gap:0.85rem; padding:0.85rem 1rem; background:rgba(45,158,107,0.03); border:1px solid rgba(45,158,107,0.18); border-radius:12px; transition:transform 0.15s, border-color 0.15s;" onmouseover="this.style.borderColor='var(--primary)';" onmouseout="this.style.borderColor='rgba(45,158,107,0.18)';">
            <div style="width:36px; height:36px; border-radius:10px; background:${act.cor}1f; border:1px solid ${act.cor}40; display:flex; align-items:center; justify-content:center; flex-shrink:0; color:${act.cor}; margin-top:2px;">
                <i data-lucide="${act.icone}" style="width:18px; height:18px;"></i>
            </div>
            <div style="flex:1; min-width:0;">
                <div style="font-size:0.9rem; font-weight:700; color:var(--text-main);">${act.titulo}</div>
                <div style="font-size:0.8rem; color:var(--text-muted); margin-top:0.2rem; line-height:1.4;">${act.detalhe}</div>
            </div>
            <div style="font-size:0.75rem; font-weight:600; color:var(--text-muted); white-space:nowrap; background:${act.cor}10; padding:0.25rem 0.65rem; border-radius:6px; border:1px solid ${act.cor}30;">
                ${formatDate(act.dataEvento || act.dataRegistro)}
            </div>
        </div>
    `).join('');
    lucide.createIcons();
}

// ============================================================
//  SALVAR (CRUD)
// ============================================================

async function salvarFuncionario() {
    const obrigatorios = [
        { id: 'func-nome', label: 'Nome Completo' },
        { id: 'func-cargo-id', label: 'Cargo' },
        { id: 'func-admissao', label: 'Data de Admissão' }
    ];

    if (!validarCamposObrigatorios('modal-funcionario', obrigatorios)) {
        return;
    }

    const nome = document.getElementById('func-nome')?.value?.trim();
    const admissao = document.getElementById('func-admissao')?.value;
    const cargoId = document.getElementById('func-cargo-id')?.value || null;
    const cargo = dpCargos.find(c => c.id === cargoId);

    const payload = {
        empresa_id: empresaId,
        nome_completo: nome,
        cpf: cleanDigits(v('func-cpf')), rg: cleanAlphaNum(v('func-rg')), rg_orgao_emissor: v('func-rg-orgao'),
        data_nascimento: v('func-nascimento') || null, sexo: v('func-sexo'),
        estado_civil: v('func-estado-civil'), escolaridade: v('func-escolaridade'),
        nome_mae: v('func-mae'), nome_pai: v('func-pai'), naturalidade: v('func-naturalidade'),
        celular: cleanDigits(v('func-celular')), telefone: cleanDigits(v('func-telefone')), email: v('func-email'),
        cep: cleanDigits(v('func-cep')), logradouro: v('func-logradouro'), numero: v('func-numero'),
        complemento: v('func-complemento'), bairro: v('func-bairro'), cidade: v('func-cidade'), uf: v('func-uf'),
        emergencia_nome: v('func-emerg-nome'), emergencia_telefone: cleanDigits(v('func-emerg-tel')), emergencia_parentesco: v('func-emerg-parent'),
        matricula: v('func-matricula'), cargo_id: cargoId || null, cargo_nome: cargo?.nome || v('func-cargo-id'),
        setor: v('func-setor'), data_admissao: admissao, tipo_contrato: v('func-tipo-contrato'),
        turno: v('func-turno'), horario_de: v('func-horario-de') || null, horario_ate: v('func-horario-ate') || null,
        salario: parseFloatOrNull('func-salario'), status: v('func-status'),
        motivo_desligamento: v('func-motivo-deslig'), data_demissao: v('func-demissao') || null,
        pis_pasep: cleanDigits(v('func-pis')), ctps_numero: v('func-ctps-num'), ctps_serie: v('func-ctps-serie'),
        ctps_uf: v('func-ctps-uf'), ctps_data_emissao: v('func-ctps-data') || null,
        tipo_certidao: v('func-certidao-tipo'), certidao_livro: v('func-certidao-livro'),
        certidao_folha: v('func-certidao-folha'), certidao_termo: v('func-certidao-termo'),
        banco: v('func-banco'), agencia: v('func-agencia'), conta: v('func-conta'),
        tipo_conta: v('func-tipo-conta'), chave_pix: v('func-pix'), observacoes: v('func-obs'),
        updated_at: new Date().toISOString(),
    };

    try {
        let err;
        let descLog = '';
        if (editIds.funcionario) {
            // Detectar modificações
            const original = dpFuncionarios.find(f => f.id === editIds.funcionario);
            const diffs = obterDiferencas(original, payload);
            
            if (diffs) {
                const motivo = prompt("Por favor, informe o motivo da alteração deste funcionário:");
                if (motivo === null) return; // Cancelou
                if (!motivo.trim()) {
                    toast('Justificativa é obrigatória para salvar as alterações.', 'error');
                    return;
                }
                descLog = `DETALHE: Alterou dados do funcionário: ${nome} | ALTERACAO: ${diffs} | MOTIVO: ${motivo}`;
            } else {
                descLog = `DETALHE: Re-salvou cadastro do funcionário: ${nome} (Sem modificações)`;
            }

            ({ error: err } = await sb.from('dp_funcionarios').update(payload).eq('id', editIds.funcionario));
            if (!err) registrarLog('dp', 'ALTERAÇÃO', descLog);
            if (!err) {
                if (pendingDpFuncPhotoFile) {
                    try { await uploadDpFuncPhoto(editIds.funcionario, pendingDpFuncPhotoFile); }
                    catch (pErr) { toast('Aviso na foto: ' + (pErr.message || pErr), 'error'); }
                } else if (pendingDpFuncRemovePhoto) {
                    try { await removeDpFuncPhotoFromDb(editIds.funcionario); }
                    catch (rErr) { console.warn('Aviso ao remover foto DP:', rErr); }
                }
            }
        } else {
            const insRes = await sb.from('dp_funcionarios').insert(payload).select('id').single();
            err = insRes.error;
            if (!err) {
                registrarLog('dp', 'INCLUSÃO', `DETALHE: Cadastrou novo funcionário: ${nome}`);
                if (pendingDpFuncPhotoFile && insRes.data?.id) {
                    try { await uploadDpFuncPhoto(insRes.data.id, pendingDpFuncPhotoFile); }
                    catch (pErr) { toast('Aviso na foto: ' + (pErr.message || pErr), 'error'); }
                }
            }
        }
        pendingDpFuncPhotoFile = null;
        pendingDpFuncRemovePhoto = false;
        if (err) throw err;
        fecharModal('modal-funcionario');
        await loadFuncionarios();
        populateFuncSelects();
        renderFuncionarios();
        renderDashboard();
        toast(editIds.funcionario ? 'Funcionário atualizado!' : 'Funcionário cadastrado com sucesso!', 'success');
    } catch (e) {
        console.error(e);
        toast('Erro ao salvar: ' + (e.message || 'Verifique os dados'), 'error');
    }
}

async function salvarAso() {
    const funcId = v('aso-func-id');
    const tipo = v('aso-tipo');
    const data = v('aso-data');
    if (!funcId || !tipo || !data) { toast('Preencha funcionário, tipo e data do exame.', 'error'); return; }

    const payload = {
        empresa_id: empresaId, funcionario_id: funcId, tipo, data_exame: data,
        data_vencimento: v('aso-vencimento') || null, periodicidade_meses: parseInt(v('aso-periodicidade')) || null,
        resultado: v('aso-resultado'), medico_nome: v('aso-medico'), medico_crm: v('aso-crm'),
        clinica: v('aso-clinica'), exames_realizados: v('aso-exames'), restricoes: v('aso-restricoes'), observacoes: v('aso-obs'),
        updated_at: new Date().toISOString(),
    };
    await crudSave('dp_asos', 'aso', payload, loadAsos, renderAsos);
}

async function salvarFerias() {
    const funcId = v('ferias-func-id');
    const aqIni = v('ferias-aq-ini');
    const aqFim = v('ferias-aq-fim');
    if (!funcId || !aqIni || !aqFim) { toast('Preencha funcionário e período aquisitivo.', 'error'); return; }

    // Calcular limite concessivo (12 meses após fim do aquisitivo)
    const concFim = new Date(aqFim + 'T00:00:00');
    concFim.setFullYear(concFim.getFullYear() + 1);

    const payload = {
        empresa_id: empresaId, funcionario_id: funcId,
        periodo_aq_inicio: aqIni, periodo_aq_fim: aqFim,
        periodo_conc_fim: concFim.toISOString().split('T')[0],
        data_inicio_gozo: v('ferias-gozo-ini') || null, data_fim_gozo: v('ferias-gozo-fim') || null,
        dias_gozados: parseInt(v('ferias-dias')) || null,
        parcela_numero: parseInt(v('ferias-parcela')) || 1,
        abono_pecuniario: v('ferias-abono') === 'true', adiantamento_13: v('ferias-13') === 'true',
        status: v('ferias-status'), data_pagamento: v('ferias-pgto') || null,
        valor_pago: parseFloatOrNull('ferias-valor'), observacoes: v('ferias-obs'),
        updated_at: new Date().toISOString(),
    };
    await crudSave('dp_ferias', 'ferias', payload, loadFerias, renderFerias);
}

async function salvarAtestado() {
    const funcId = v('atestado-func-id');
    const tipo = v('atestado-tipo');
    const inicio = v('atestado-inicio');
    if (!funcId || !tipo || !inicio) { toast('Preencha funcionário, tipo e data de início.', 'error'); return; }

    const payload = {
        empresa_id: empresaId, funcionario_id: funcId, tipo, data_inicio: inicio,
        data_fim: v('atestado-fim') || null, dias: parseInt(v('atestado-dias')) || null,
        cid: v('atestado-cid'), medico_nome: v('atestado-medico'), medico_crm: v('atestado-crm'),
        numero_beneficio: v('atestado-beneficio'), data_pericia: v('atestado-pericia') || null,
        status: v('atestado-status'), retorno_efetivo: v('atestado-retorno') || null, observacoes: v('atestado-obs'),
        updated_at: new Date().toISOString(),
    };
    await crudSave('dp_atestados', 'atestado', payload, loadAtestados, renderAtestados);
}

async function salvarEpi() {
    const funcId = v('epi-func-id');
    const nome = v('epi-nome');
    const entrega = v('epi-entrega');
    if (!funcId || !nome || !entrega) { toast('Preencha funcionário, nome do EPI e data de entrega.', 'error'); return; }

    const payload = {
        empresa_id: empresaId, funcionario_id: funcId, nome_epi: nome, ca_numero: v('epi-ca'),
        ca_vencimento: v('epi-ca-venc') || null, fabricante: v('epi-fabricante'),
        quantidade: parseInt(v('epi-qtd')) || 1, data_entrega: entrega,
        data_vencimento_epi: v('epi-venc-epi') || null, motivo: v('epi-motivo'),
        assinatura_recebido: v('epi-assinatura') === 'true', observacoes: v('epi-obs'),
        updated_at: new Date().toISOString(),
    };

    try {
        const originalRecord = editIds.epi ? dpEpis.find(x => x.id === editIds.epi) : null;
        const ok = await processarMovimentacaoEstoque('epi', originalRecord, payload);
        if (!ok) return; // Erro de estoque ou cancelamento
        
        await crudSave('dp_epis', 'epi', payload, loadEpis, renderEpis);
    } catch (err) {
        console.error('[DP salvarEpi] Erro:', err);
        toast('Erro ao registrar entrega de EPI: ' + (err.message || ''), 'error');
    }
}

function calcularVencimentoUniforme() {
    const dtEntregaStr = v('unif-entrega');
    const meses = parseInt(v('unif-validade-meses')) || 0;
    if (dtEntregaStr && meses > 0) {
        const dt = new Date(dtEntregaStr + 'T00:00:00');
        dt.setMonth(dt.getMonth() + meses);
        const yyyy = dt.getFullYear();
        const mm = String(dt.getMonth() + 1).padStart(2, '0');
        const dd = String(dt.getDate()).padStart(2, '0');
        document.getElementById('unif-vencimento').value = `${yyyy}-${mm}-${dd}`;
    }
}

async function salvarUniforme() {
    const funcId = v('unif-func-id');
    const item = v('unif-item');
    const entrega = v('unif-entrega');
    if (!funcId || !item || !entrega) { toast('Preencha funcionário, item e data de entrega.', 'error'); return; }

    const itemId = v('unif-estoque-id');
    const estoqueItem = dpEstoqueItens.find(i => i.id === itemId);
    const estadoUniforme = estoqueItem?.condicao || 'NOVO';

    const payload = {
        empresa_id: empresaId, funcionario_id: funcId, item, tamanho: v('unif-tamanho'),
        quantidade: parseInt(v('unif-qtd')) || 1, data_entrega: entrega,
        validade_meses: parseInt(v('unif-validade-meses')) || null,
        data_vencimento: v('unif-vencimento') || null,
        estado: estadoUniforme, motivo: v('unif-motivo'), observacoes: v('unif-obs'),
        updated_at: new Date().toISOString(),
    };

    try {
        const originalRecord = editIds.uniforme ? dpUniformes.find(x => x.id === editIds.uniforme) : null;
        const ok = await processarMovimentacaoEstoque('uniforme', originalRecord, payload);
        if (!ok) return; // Erro de estoque ou cancelamento
        
        await crudSave('dp_uniformes', 'uniforme', payload, loadUniformes, renderUniformes);
    } catch (err) {
        console.error('[DP salvarUniforme] Erro:', err);
        toast('Erro ao registrar entrega de uniforme: ' + (err.message || ''), 'error');
    }
}

async function salvarBeneficio() {
    const funcId = v('benef-func-id');
    const tipo = v('benef-tipo');
    const inicio = v('benef-inicio');
    if (!funcId || !tipo || !inicio) { toast('Preencha funcionário, tipo e data de início.', 'error'); return; }

    const payload = {
        empresa_id: empresaId, funcionario_id: funcId, tipo, descricao: v('benef-desc'),
        valor: parseFloatOrNull('benef-valor'), valor_desconto_func: parseFloatOrNull('benef-desconto'),
        operadora: v('benef-operadora'), numero_cartao: v('benef-cartao'),
        data_inicio: inicio, data_fim: v('benef-fim') || null,
        ativo: v('benef-ativo') === 'true', observacoes: v('benef-obs'),
        updated_at: new Date().toISOString(),
    };
    await crudSave('dp_beneficios', 'beneficio', payload, loadBeneficios, renderBeneficios);
}

async function salvarContrato() {
    const funcId = v('contr-func-id');
    const inicio = v('contr-inicio');
    if (!funcId || !inicio) { toast('Preencha funcionário e data de início.', 'error'); return; }

    const payload = {
        empresa_id: empresaId, funcionario_id: funcId, data_inicio: inicio,
        data_fim_45: v('contr-fim45') || null, data_fim_90: v('contr-fim90') || null,
        status_45: v('contr-status45'), data_avaliacao_45: v('contr-data45') || null,
        avaliador_45: v('contr-aval45'), avaliacao_45: v('contr-avaliacao45'),
        status_90: v('contr-status90'), data_avaliacao_90: v('contr-data90') || null,
        avaliador_90: v('contr-aval90'), avaliacao_90: v('contr-avaliacao90'),
        resultado_final: v('contr-resultado') || null, data_efetivacao: v('contr-data-efetivacao') || null,
        observacoes: v('contr-obs'), updated_at: new Date().toISOString(),
    };
    await crudSave('dp_contratos_exp', 'contrato', payload, loadContratos, renderContratos);
}

async function salvarChecklist() {
    const funcId = v('check-func-id');
    const periodo = v('check-periodo');
    if (!funcId || !periodo) { toast('Preencha funcionário e período.', 'error'); return; }

    const scores = {};
    let total = 0; let count = 0;
    CHECKLIST_CRITERIOS.forEach(c => {
        const val = getStarValue(c.key);
        scores[c.key] = val || null;
        if (val) { total += val; count++; }
    });
    const nota_media = count > 0 ? parseFloat((total / count).toFixed(2)) : null;

    const payload = {
        empresa_id: empresaId, funcionario_id: funcId, periodo,
        data_avaliacao: v('check-data') || null, avaliador: v('check-avaliador'),
        ...scores, nota_media,
        recomendacao: v('check-recomendacao') || null,
        assinatura_func: v('check-assin-func') === 'true',
        assinatura_gestor: v('check-assin-gestor') === 'true',
        comentarios: v('check-comentarios'), updated_at: new Date().toISOString(),
    };
    await crudSave('dp_checklist_exp', 'checklist', payload, loadChecklist, renderChecklist);
}

async function salvarCargo() {
    const nome = v('cargo-nome')?.trim();
    if (!nome) { toast('Nome do cargo é obrigatório.', 'error'); return; }

    const payload = {
        empresa_id: empresaId, nome, cbo: v('cargo-cbo'), nivel: v('cargo-nivel'),
        carga_horaria: parseInt(v('cargo-ch')) || 220,
        salario_base: parseFloatOrNull('cargo-salario-base'),
        salario_minimo: parseFloatOrNull('cargo-salario-min'),
        salario_maximo: parseFloatOrNull('cargo-salario-max'),
        descricao: v('cargo-descricao'), responsabilidades: v('cargo-responsabilidades'),
        requisitos: v('cargo-requisitos'), beneficios_padrao: v('cargo-beneficios'),
        ativo: v('cargo-ativo') !== 'false', updated_at: new Date().toISOString(),
    };

    try {
        let err;
        let descLog = '';
        let novoCargoId = null;
        if (editIds.cargo) {
            const original = dpCargos.find(c => c.id === editIds.cargo);
            const diffs = obterDiferencas(original, payload);
            
            if (diffs) {
                const motivo = prompt("Por favor, informe o motivo da alteração deste cargo:");
                if (motivo === null) return;
                if (!motivo.trim()) {
                    toast('Justificativa é obrigatória para salvar as alterações.', 'error');
                    return;
                }
                descLog = `DETALHE: Alterou dados do cargo: ${nome} | ALTERACAO: ${diffs} | MOTIVO: ${motivo}`;
            } else {
                descLog = `DETALHE: Re-salvou cadastro do cargo: ${nome} (Sem modificações)`;
            }

            ({ error: err } = await sb.from('dp_cargos').update(payload).eq('id', editIds.cargo));
            if (!err) registrarLog('dp', 'ALTERAÇÃO', descLog);
        } else {
            let res;
            ({ error: err, data: res } = await sb.from('dp_cargos').insert(payload).select());
            if (!err) registrarLog('dp', 'INCLUSÃO', `DETALHE: Cadastrou novo cargo: ${nome}`);
            if (res && res.length > 0) novoCargoId = res[0].id;
        }
        if (err) throw err;
        fecharModal('modal-cargo');
        await loadCargos();
        renderCargos();
        populateFuncSelects();
        if (novoCargoId) {
            const cargoSel = document.getElementById('func-cargo-id');
            if (cargoSel) cargoSel.value = novoCargoId;
        }
        toast(editIds.cargo ? 'Cargo atualizado!' : 'Cargo cadastrado!', 'success');
    } catch(e) {
        toast('Erro ao salvar cargo: ' + (e.message || ''), 'error');
    }
}

async function salvarSetor() {
    const nome = v('setor-nome')?.trim();
    if (!nome) { toast('Nome do setor é obrigatório.', 'error'); return; }

    const payload = {
        empresa_id: empresaId, nome,
        descricao: v('setor-descricao'),
        ativo: v('setor-ativo') !== 'false', updated_at: new Date().toISOString(),
    };

    try {
        let err;
        let descLog = '';
        let novoSetorNome = null;
        if (editIds.setor) {
            const original = dpSetores.find(s => s.id === editIds.setor);
            const diffs = obterDiferencas(original, payload);
            
            if (diffs) {
                const motivo = prompt("Por favor, informe o motivo da alteração deste setor:");
                if (motivo === null) return;
                if (!motivo.trim()) {
                    toast('Justificativa é obrigatória para salvar as alterações.', 'error');
                    return;
                }
                descLog = `DETALHE: Alterou dados do setor: ${nome} | ALTERACAO: ${diffs} | MOTIVO: ${motivo}`;
            } else {
                descLog = `DETALHE: Re-salvou cadastro do setor: ${nome} (Sem modificações)`;
            }

            ({ error: err } = await sb.from('dp_setores').update(payload).eq('id', editIds.setor));
            if (!err) registrarLog('dp', 'ALTERAÇÃO', descLog);
        } else {
            let res;
            ({ error: err, data: res } = await sb.from('dp_setores').insert(payload).select());
            if (!err) registrarLog('dp', 'INCLUSÃO', `DETALHE: Cadastrou novo setor: ${nome}`);
            if (res && res.length > 0) novoSetorNome = res[0].nome;
            else novoSetorNome = nome;
        }
        if (err) throw err;
        fecharModal('modal-setor');
        await loadSetores();
        renderSetores();
        populateFuncSelects();
        if (novoSetorNome) {
            const setorSel = document.getElementById('func-setor');
            if (setorSel) setorSel.value = novoSetorNome;
        }
        toast(editIds.setor ? 'Setor atualizado!' : 'Setor cadastrado!', 'success');
    } catch(e) {
        toast('Erro ao salvar setor: ' + (e.message || ''), 'error');
    }
}

// Helper genérico de CRUD
async function crudSave(table, editKey, payload, loadFn, renderFn) {
    const modal = {
        aso: 'modal-aso', ferias: 'modal-ferias', ponto: 'modal-ponto', atestado: 'modal-atestado',
        epi: 'modal-epi', uniforme: 'modal-uniforme', beneficio_catalogo: 'modal-beneficio-catalogo', beneficio: 'modal-beneficio',
        contrato: 'modal-contrato', checklist: 'modal-checklist',
    }[editKey];
    try {
        let err;
        let acaoLog = editIds[editKey] ? 'ALTERAÇÃO' : 'INCLUSÃO';
        
        // Buscar nome do funcionário na lista local
        let nomeFunc = '';
        if (payload.funcionario_id) {
            const funcObj = dpFuncionarios.find(f => f.id === payload.funcionario_id);
            if (funcObj) nomeFunc = ` do funcionário ${funcObj.nome_completo}`;
        }

        let descLog = `${editIds[editKey] ? 'Alterou' : 'Adicionou'} registro de `;
        
        switch(editKey) {
            case 'aso':
                descLog += `ASO ${payload.tipo}${nomeFunc} (Resultado: ${payload.resultado})`;
                break;
            case 'ferias':
                descLog += `Férias${nomeFunc} (Início do Gozo: ${payload.data_inicio_gozo || 'Não definido'}, Dias: ${payload.dias_gozados || 0})`;
                break;
            case 'ponto':
                descLog += `Ponto / Ocorrência de ${payload.tipo}${nomeFunc} na data ${payload.data}`;
                break;
            case 'atestado':
                descLog += `Atestado / Afastamento (${payload.tipo})${nomeFunc} (Início: ${payload.data_inicio}, Dias: ${payload.dias || 'Não informado'})`;
                break;
            case 'epi':
                descLog += `Entrega de EPI "${payload.nome_epi}"${nomeFunc} (CA: ${payload.ca_numero || '—'}, Qtd: ${payload.quantidade})`;
                break;
            case 'uniforme':
                descLog += `Entrega de Uniforme "${payload.item}"${nomeFunc} (Tamanho: ${payload.tamanho || '—'}, Qtd: ${payload.quantidade})`;
                break;
            case 'beneficio_catalogo':
                descLog += `Benefício no Catálogo "${payload.nome}" (Valor Ref: R$ ${payload.valor_padrao || '0,00'})`;
                break;
            case 'beneficio':
                descLog += `Benefício de ${payload.tipo}${nomeFunc} (Valor: R$ ${payload.valor || '0,00'})`;
                break;
            case 'contrato':
                descLog += `Contrato de Experiência${nomeFunc} (Início: ${payload.data_inicio})`;
                break;
            case 'checklist':
                descLog += `Avaliação de Experiência (${payload.periodo === '45_DIAS' ? '45 dias' : '90 dias'})${nomeFunc} (Média: ${payload.nota_media} ★, Recomendação: ${payload.recomendacao})`;
                break;
            default:
                descLog += `registro no submódulo ${editKey}${nomeFunc}`;
        }

        let finalAuditDescription = `DETALHE: ${descLog}`;

        if (editIds[editKey]) {
            // Obter array correspondente
            const stateLists = {
                aso: dpAsos, ferias: dpFerias, ponto: dpPonto, atestado: dpAtestados,
                epi: dpEpis, uniforme: dpUniformes, beneficio_catalogo: dpBeneficiosCatalogo, beneficio: dpBeneficios,
                contrato: dpContratos, checklist: dpChecklist
            };
            const list = stateLists[editKey] || [];
            const original = list.find(x => x.id === editIds[editKey]);
            const diffs = obterDiferencas(original, payload);
            
            if (diffs) {
                const motivo = prompt(`Por favor, informe o motivo da alteração deste registro de ${editKey}:`);
                if (motivo === null) return; // Cancelou
                if (!motivo.trim()) {
                    toast('Justificativa é obrigatória para salvar as alterações.', 'error');
                    return;
                }
                finalAuditDescription = `DETALHE: ${descLog} | ALTERACAO: ${diffs} | MOTIVO: ${motivo}`;
            } else {
                finalAuditDescription = `DETALHE: Re-salvou registro de ${editKey}${nomeFunc} (Sem modificações)`;
            }

            ({ error: err } = await sb.from(table).update(payload).eq('id', editIds[editKey]));
        } else {
            ({ error: err } = await sb.from(table).insert(payload));
        }

        if (err) throw err;
        registrarLog('dp', acaoLog, finalAuditDescription);
        if (modal) fecharModal(modal, true);
        await loadFn();
        renderFn();
        renderDashboard();
        toast(editIds[editKey] ? 'Registro atualizado!' : 'Registro salvo com sucesso!', 'success');
    } catch(e) {
        console.error(e);
        toast('Erro ao salvar: ' + (e.message || 'Verifique os dados'), 'error');
    }
}

// ============================================================
//  DELETAR
// ============================================================

// Global modal security resolver
let currentSecurityConfirmResolver = null;
let currentSecurityGeneratedCode = '';

function requestSecurityConfirmation() {
    return new Promise((resolve) => {
        currentSecurityConfirmResolver = resolve;
        
        // Gerar código aleatório de 6 dígitos
        currentSecurityGeneratedCode = Math.floor(100000 + Math.random() * 900000).toString();
        
        const displayBox = document.getElementById('secConfirmDisplayCode');
        if (displayBox) displayBox.innerText = currentSecurityGeneratedCode;

        // Limpar inputs de PIN
        const inputs = document.querySelectorAll('.sec-pin-input');
        inputs.forEach(inp => {
            inp.value = '';
            inp.style.borderColor = 'transparent';
        });

        const errorMsg = document.getElementById('secConfirmErrorMsg');
        if (errorMsg) errorMsg.style.display = 'none';

        const modal = document.getElementById('modalSecurityConfirm');
        if (modal) {
            modal.style.display = 'flex';
            setTimeout(() => { if (inputs[0]) inputs[0].focus(); }, 100);
        }
        if (window.lucide) lucide.createIcons();
    });
}

function closeSecurityConfirmModal() {
    const modal = document.getElementById('modalSecurityConfirm');
    if (modal) modal.style.display = 'none';
    if (currentSecurityConfirmResolver) {
        currentSecurityConfirmResolver(false);
        currentSecurityConfirmResolver = null;
    }
}

function secPinInputHandler(input, index) {
    const inputs = document.querySelectorAll('.sec-pin-input');
    const val = input.value.replace(/[^0-9]/g, '');
    input.value = val;

    if (val) {
        input.style.borderColor = '#10b981';
        if (index < inputs.length - 1) {
            inputs[index + 1].focus();
        }
    } else {
        input.style.borderColor = 'transparent';
    }

    const fullCode = Array.from(inputs).map(i => i.value).join('');
    if (fullCode.length === 6 && index === 5) {
        const btn = document.getElementById('btnSecConfirmSubmit');
        if (btn) btn.focus();
    }
}

function secPinKeyDownHandler(input, event, index) {
    const inputs = document.querySelectorAll('.sec-pin-input');
    if (event.key === 'Backspace' && !input.value && index > 0) {
        inputs[index - 1].focus();
    }
}

function secConfirmSubmit() {
    const inputs = document.querySelectorAll('.sec-pin-input');
    const enteredCode = Array.from(inputs).map(i => i.value).join('');
    const errorMsg = document.getElementById('secConfirmErrorMsg');

    if (enteredCode === currentSecurityGeneratedCode) {
        if (errorMsg) errorMsg.style.display = 'none';
        const modal = document.getElementById('modalSecurityConfirm');
        if (modal) modal.style.display = 'none';
        if (currentSecurityConfirmResolver) {
            currentSecurityConfirmResolver(true);
            currentSecurityConfirmResolver = null;
        }
    } else {
        if (errorMsg) {
            errorMsg.innerText = 'Código incorreto! Tente novamente.';
            errorMsg.style.display = 'block';
        }
        inputs.forEach(i => {
            i.value = '';
            i.style.borderColor = '#ef4444';
        });
        if (inputs[0]) inputs[0].focus();
    }
}

async function deletarRegistro(tipo, id) {
    // 🔍 Validação de Integridade Referencial antes de confirmar exclusão
    if (tipo === 'funcionario') {
        try {
            const checks = await Promise.all([
                sb.from('dp_asos').select('id', { count: 'exact', head: true }).eq('funcionario_id', id),
                sb.from('dp_ferias').select('id', { count: 'exact', head: true }).eq('funcionario_id', id),
                sb.from('dp_ponto').select('id', { count: 'exact', head: true }).eq('funcionario_id', id),
                sb.from('dp_atestados').select('id', { count: 'exact', head: true }).eq('funcionario_id', id),
                sb.from('dp_epis').select('id', { count: 'exact', head: true }).eq('funcionario_id', id),
                sb.from('dp_uniformes').select('id', { count: 'exact', head: true }).eq('funcionario_id', id),
                sb.from('dp_beneficios').select('id', { count: 'exact', head: true }).eq('funcionario_id', id),
                sb.from('dp_contratos_exp').select('id', { count: 'exact', head: true }).eq('funcionario_id', id),
                sb.from('dp_checklist_exp').select('id', { count: 'exact', head: true }).eq('funcionario_id', id),
            ]);

            const vinculados = [];
            if (checks[0].count > 0) vinculados.push(`${checks[0].count} ASO(s)`);
            if (checks[1].count > 0) vinculados.push(`${checks[1].count} registro(s) de Férias`);
            if (checks[2].count > 0) vinculados.push(`${checks[2].count} registro(s) de Ponto`);
            if (checks[3].count > 0) vinculados.push(`${checks[3].count} Atestado(s)/Afastamento(s)`);
            if (checks[4].count > 0) vinculados.push(`${checks[4].count} entrega(s) de EPI`);
            if (checks[5].count > 0) vinculados.push(`${checks[5].count} entrega(s) de Uniforme`);
            if (checks[6].count > 0) vinculados.push(`${checks[6].count} Benefício(s)`);
            if (checks[7].count > 0) vinculados.push(`${checks[7].count} Contrato(s) de Experiência`);
            if (checks[8].count > 0) vinculados.push(`${checks[8].count} Avaliação(ões) de Experiência`);

            if (vinculados.length > 0) {
                const funcObj = dpFuncionarios.find(x => x.id === id);
                const nomeFunc = funcObj ? funcObj.nome_completo : 'o funcionário';
                toast(`Não é possível excluir ${nomeFunc}. Existem vínculos ativos.`, 'error');
                return;
            }
        } catch (errCheck) {
            console.error('[Integridade] Erro ao verificar vínculos do funcionário:', errCheck);
        }
    } else if (tipo === 'cargo') {
        try {
            const { count } = await sb.from('dp_funcionarios').select('id', { count: 'exact', head: true }).eq('cargo_id', id);
            if (count > 0) {
                const cargoObj = dpCargos.find(x => x.id === id);
                const nomeCargo = cargoObj ? cargoObj.nome : 'este cargo';
                toast(`Não é possível excluir o cargo ${nomeCargo}. Há funcionário(s) associado(s).`, 'error');
                return;
            }
        } catch (errCheck) {
            console.error('[Integridade] Erro ao verificar vínculos do cargo:', errCheck);
        }
    } else if (tipo === 'setor') {
        try {
            const setorObj = dpSetores.find(x => x.id === id);
            const nomeSetor = setorObj ? setorObj.nome : '';
            if (nomeSetor) {
                const count = dpFuncionarios.filter(f => (f.setor || '').trim().toLowerCase() === nomeSetor.trim().toLowerCase()).length;
                if (count > 0) {
                    toast(`Não é possível excluir o setor ${nomeSetor}. Há funcionário(s) associado(s).`, 'error');
                    return;
                }
            }
        } catch (errCheck) {
            console.error('[Integridade] Erro ao verificar vínculos do setor:', errCheck);
        }
    }

    // Solicitar confirmação no modal oficial de 6 dígitos
    const confirmado = await requestSecurityConfirmation();
    if (!confirmado) return;

    const tableMap = {
        funcionario: 'dp_funcionarios', aso: 'dp_asos', ferias: 'dp_ferias',
        atestado: 'dp_atestados', epi: 'dp_epis', uniforme: 'dp_uniformes', beneficio_catalogo: 'dp_beneficios_catalogo', beneficio: 'dp_beneficios',
        contrato: 'dp_contratos_exp', checklist: 'dp_checklist_exp', cargo: 'dp_cargos', setor: 'dp_setores',
        estoque_item: 'dp_estoque_itens',
    };
    const loadMap = {
        funcionario: loadFuncionarios, aso: loadAsos, ferias: loadFerias,
        atestado: loadAtestados, epi: loadEpis, uniforme: loadUniformes, beneficio_catalogo: loadBeneficiosCatalogo, beneficio: loadBeneficios,
        contrato: loadContratos, checklist: loadChecklist, cargo: loadCargos, setor: loadSetores,
        estoque_item: loadEstoqueItens,
    };
    const renderMap = {
        funcionario: renderFuncionarios, aso: renderAsos, ferias: renderFerias,
        atestado: renderAtestados, epi: renderEpis, uniforme: renderUniformes, beneficio_catalogo: renderBeneficiosCatalogo, beneficio: renderBeneficios,
        contrato: renderContratos, checklist: renderChecklist, cargo: renderCargos, setor: renderSetores,
        estoque_item: renderEstoque,
    };

    let descExclusao = `Excluiu registro do tipo ${tipo} (ID: ${id})`;
    try {
        if (tipo === 'funcionario') {
            const item = dpFuncionarios.find(x => x.id === id);
            if (item) descExclusao = `Excluiu cadastro do funcionário ${item.nome_completo} (CPF: ${item.cpf || 'Não informado'})`;
        } else if (tipo === 'aso') {
            const item = dpAsos.find(x => x.id === id);
            if (item) descExclusao = `Excluiu ASO (${item.tipo}) do funcionário ${item.funcionario_nome}`;
        } else if (tipo === 'ferias') {
            const item = dpFerias.find(x => x.id === id);
            if (item) descExclusao = `Excluiu registro de Férias do funcionário ${item.funcionario_nome}`;
        } else if (tipo === 'ponto') {
            const item = dpPonto.find(x => x.id === id);
            if (item) descExclusao = `Excluiu Ocorrência de Ponto (${item.tipo}) do funcionário ${item.funcionario_nome}`;
        } else if (tipo === 'atestado') {
            const item = dpAtestados.find(x => x.id === id);
            if (item) descExclusao = `Excluiu Atestado / Afastamento (${item.tipo}) do funcionário ${item.funcionario_nome}`;
        } else if (tipo === 'epi') {
            const item = dpEpis.find(x => x.id === id);
            if (item) {
                descExclusao = `Excluiu entrega de EPI (${item.nome_epi}) do funcionário ${item.funcionario_nome}`;
                // Devolver estoque
                const stockItem = dpEstoqueItens.find(i => i.tipo === 'EPI' && i.nome === item.nome_epi);
                if (stockItem) {
                    const novoSaldo = (stockItem.quantidade_atual || 0) + (item.quantidade || 1);
                    await sb.from('dp_estoque_itens').update({ quantidade_atual: novoSaldo }).eq('id', stockItem.id);
                    await sb.from('dp_estoque_movimentacoes').insert([{
                        empresa_id: empresaId,
                        item_id: stockItem.id,
                        tipo: 'ESTORNO',
                        quantidade: item.quantidade || 1,
                        motivo: `Devolução por cancelamento de entrega para ${item.funcionario_nome}`,
                        data: new Date()
                    }]);
                    await loadEstoqueItens();
                    populateEstoqueSelects();
                    renderEstoque();
                }
            }
        } else if (tipo === 'uniforme') {
            const item = dpUniformes.find(x => x.id === id);
            if (item) {
                descExclusao = `Excluiu entrega de Uniforme (${item.item}) do funcionário ${item.funcionario_nome}`;
                // Devolver estoque
                const stockItem = dpEstoqueItens.find(i => i.tipo === 'UNIFORME' && i.nome === item.item && i.tamanho === item.tamanho);
                if (stockItem) {
                    const novoSaldo = (stockItem.quantidade_atual || 0) + (item.quantidade || 1);
                    await sb.from('dp_estoque_itens').update({ quantidade_atual: novoSaldo }).eq('id', stockItem.id);
                    await sb.from('dp_estoque_movimentacoes').insert([{
                        empresa_id: empresaId,
                        item_id: stockItem.id,
                        tipo: 'ESTORNO',
                        quantidade: item.quantidade || 1,
                        motivo: `Devolução por cancelamento de entrega para ${item.funcionario_nome}`,
                        data: new Date()
                    }]);
                    await loadEstoqueItens();
                    populateEstoqueSelects();
                    renderEstoque();
                }
            }
        } else if (tipo === 'beneficio') {
            const item = dpBeneficios.find(x => x.id === id);
            if (item) descExclusao = `Excluiu benefício (${item.tipo}) do funcionário ${item.funcionario_nome}`;
        } else if (tipo === 'contrato') {
            const item = dpContratos.find(x => x.id === id);
            if (item) descExclusao = `Excluiu Contrato de Experiência do funcionário ${item.funcionario_nome}`;
        } else if (tipo === 'checklist') {
            const item = dpChecklist.find(x => x.id === id);
            if (item) descExclusao = `Excluiu Avaliação de Experiência (${item.periodo}) do funcionário ${item.funcionario_nome}`;
        } else if (tipo === 'cargo') {
            const item = dpCargos.find(x => x.id === id);
            if (item) descExclusao = `Excluiu o cargo ${item.nome} (CBO: ${item.cbo || '—'})`;
        } else if (tipo === 'estoque_item') {
            const item = dpEstoqueItens.find(x => x.id === id);
            if (item) descExclusao = `Excluiu item de estoque ${item.nome} (${item.tipo})`;
        }
    } catch (errInfo) {
        console.warn('Erro ao obter detalhes para auditoria:', errInfo);
    }

    try {
        const { error } = await sb.from(tableMap[tipo]).delete().eq('id', id);
        if (error) throw error;
        registrarLog('dp', 'EXCLUSÃO', descExclusao);
        if (loadMap[tipo]) await loadMap[tipo]();
        if (renderMap[tipo]) renderMap[tipo]();
        if (typeof renderDashboard === 'function') renderDashboard();
        toast('Registro excluído com sucesso!', 'success');
    } catch(e) {
        toast('Erro ao excluir: ' + (e.message || ''), 'error');
    }
}

// ============================================================
//  NAVEGAÇÃO DE ABAS
// ============================================================

function switchTab(tabId) {
    document.querySelectorAll('.tabs-wrapper > .tabs-header > .tab-item').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.dp-container > .view-section').forEach(s => s.classList.remove('active'));

    const btn = document.getElementById(`tab-${tabId}`);
    if (btn) btn.classList.add('active');
    const section = document.getElementById(`view-${tabId}`);
    if (section) section.classList.add('active');

    // Renderizar aba ao entrar
    const renderMap = {
        funcionarios: renderFuncionarios, aso: renderAsos, ferias: renderFerias,
        epis: () => {
            switchSubTab('epis', 'epi');
        },
        contratos: () => {
            switchSubTab('contratos', 'exp');
        },
        cargos: () => {
            switchSubTab('cargos', 'cargos');
        },
        historico: renderHistorico,
    };
    if (renderMap[tabId]) renderMap[tabId]();
    if (window.lucide) lucide.createIcons();
}

function switchSubTab(prefix, subId) {
    const container = document.getElementById(`view-${prefix}`);
    if (!container) return;
    container.querySelectorAll('.tabs-header > .tab-item').forEach(b => b.classList.remove('active'));
    container.querySelectorAll(':scope > .view-section').forEach(s => s.classList.remove('active'));
    const btn = document.getElementById(`sub-${prefix}-${subId}`);
    if (btn) btn.classList.add('active');
    const sec = document.getElementById(`sub-view-${prefix}-${subId}`);
    if (sec) sec.classList.add('active');
    const renderMap = { 
        'ponto-atestados': renderAtestados, 
        'epis-epi': renderEpis, 
        'epis-uniforme': renderUniformes, 
        'epis-estoque': renderEstoque, 
        'contratos-exp': renderContratos, 
        'contratos-check': renderChecklist,
        'cargos-cargos': renderCargos,
        'cargos-catalogo': renderBeneficiosCatalogo,
        'cargos-beneficios': renderBeneficios,
        'cargos-setores': renderSetores
    };
    if (renderMap[`${prefix}-${subId}`]) renderMap[`${prefix}-${subId}`]();
    if (window.lucide) lucide.createIcons();
}

// ============================================================
//  HELPERS: PAGINAÇÃO E ORDENAÇÃO
// ============================================================

function paginate(key, totalItems) {
    const total = Math.ceil(totalItems / PER_PAGE) || 1;
    if (pages[key] > total) pages[key] = total;
    return { page: pages[key], total };
}

function renderPagination(btnContainerId, infoId, currentPage, totalPages, totalItems, renderFnName) {
    const infoEl = document.getElementById(infoId);
    if (infoEl) {
        const from = Math.min((currentPage - 1) * PER_PAGE + 1, totalItems);
        const to = Math.min(currentPage * PER_PAGE, totalItems);
        infoEl.textContent = `Mostrando ${from}–${to} de ${totalItems} registro(s)`;
    }
    const btns = document.getElementById(btnContainerId);
    if (!btns) return;
    let html = `<button class="page-btn" onclick="changePage('${renderFnName.replace('render','').toLowerCase()}',${currentPage - 1},'${renderFnName}')" ${currentPage <= 1 ? 'disabled' : ''}>‹ Ant.</button>`;
    const start = Math.max(1, currentPage - 2);
    const end = Math.min(totalPages, start + 4);
    for (let i = start; i <= end; i++) html += `<button class="page-btn ${i === currentPage ? 'active' : ''}" onclick="changePage('${renderFnName.replace('render','').toLowerCase()}',${i},'${renderFnName}')">${i}</button>`;
    html += `<button class="page-btn" onclick="changePage('${renderFnName.replace('render','').toLowerCase()}',${currentPage + 1},'${renderFnName}')" ${currentPage >= totalPages ? 'disabled' : ''}>Próx. ›</button>`;
    btns.innerHTML = html;
}

function changePage(key, page, renderFn) {
    if (page < 1) return;
    pages[key] = page;
    window[renderFn]();
}

function sortTable(key, column) {
    if (sorts[key].key === column) {
        sorts[key].dir = sorts[key].dir === 'asc' ? 'desc' : 'asc';
    } else {
        sorts[key].key = column;
        sorts[key].dir = 'asc';
    }
    const renderMap = {
        funcionarios: renderFuncionarios, asos: renderAsos, ferias: renderFerias,
        ponto: renderPonto, atestados: renderAtestados, epis: renderEpis,
        uniformes: renderUniformes, estoque: renderEstoque, beneficios: renderBeneficios, 
        contratos: renderContratos, checklist: renderChecklist, cargos: renderCargos,
    };
    if (renderMap[key]) renderMap[key]();
}

function semanticSort(list, sort) {
    return [...list].sort((a, b) => {
        let va = a[sort.key], vb = b[sort.key];
        // Date fields
        const dateCols = ['data_nascimento','data_admissao','data_exame','data_vencimento','data_entrega','periodo_aq_inicio','data','data_inicio','data_inicio_gozo','data_avaliacao','created_at','data_fim_45','data_fim_90','ca_vencimento'];
        if (dateCols.includes(sort.key)) {
            va = va ? new Date(va).getTime() : 0;
            vb = vb ? new Date(vb).getTime() : 0;
        } else if (typeof va === 'number' || typeof vb === 'number' || ['salario','nota_media','minutos','dias_gozados','dias','quantidade','carga_horaria','salario_base'].includes(sort.key)) {
            va = parseFloat(va) || 0; vb = parseFloat(vb) || 0;
        } else {
            va = (va || '').toString().toLowerCase();
            vb = (vb || '').toString().toLowerCase();
            return sort.dir === 'asc' ? va.localeCompare(vb, undefined, {numeric:true}) : vb.localeCompare(va, undefined, {numeric:true});
        }
        if (va < vb) return sort.dir === 'asc' ? -1 : 1;
        if (va > vb) return sort.dir === 'asc' ? 1 : -1;
        return 0;
    });
}

// ============================================================
//  HELPERS: FORMULÁRIOS
// ============================================================

function v(id) { return document.getElementById(id)?.value || ''; }
function parseFloatOrNull(id) { const val = parseFloat(v(id)); return isNaN(val) ? null : val; }

function toggleAsoVencimento() {
    const tipo = v('aso-tipo');
    const showVenc = ['PERIODICO','MUDANCA_FUNCAO'].includes(tipo);
    const vencWrap = document.getElementById('aso-venc-wrap');
    const periodWrap = document.getElementById('aso-period-wrap');
    if (vencWrap) vencWrap.style.display = showVenc ? 'flex' : 'none';
    if (periodWrap) periodWrap.style.display = showVenc ? 'flex' : 'none';
}

function calcularFimGozoFerias() {
    const ini = v('ferias-gozo-ini');
    const dias = parseInt(v('ferias-dias'));
    if (ini && !isNaN(dias) && dias > 0) {
        const d = new Date(ini + 'T00:00:00');
        d.setDate(d.getDate() + dias - 1);
        document.getElementById('ferias-gozo-fim').value = d.toISOString().split('T')[0];
    } else {
        document.getElementById('ferias-gozo-fim').value = '';
    }
}

function calcularDiasAtestado() {
    const ini = v('atestado-inicio');
    const fim = v('atestado-fim');
    if (ini && fim) {
        const d1 = new Date(ini + 'T00:00:00');
        const d2 = new Date(fim + 'T00:00:00');
        const dias = Math.round((d2 - d1) / 86400000) + 1;
        document.getElementById('atestado-dias').value = dias > 0 ? dias : '';
    }
}

function calcularDatasContrato() {
    const inicio = v('contr-inicio');
    if (!inicio) return;
    const d = new Date(inicio + 'T00:00:00');
    const d45 = new Date(d); d45.setDate(d.getDate() + 45);
    const d90 = new Date(d); d90.setDate(d.getDate() + 90);
    document.getElementById('contr-fim45').value = d45.toISOString().split('T')[0];
    document.getElementById('contr-fim90').value = d90.toISOString().split('T')[0];
}

function autoPreencherContrato() {
    const funcId = v('contr-func-id');
    const func = dpFuncionarios.find(f => f.id === funcId);
    if (func && func.data_admissao && !v('contr-inicio')) {
        document.getElementById('contr-inicio').value = func.data_admissao;
        calcularDatasContrato();
    }
}

async function buscarCep(cep) {
    const clean = cep.replace(/\D/g, '');
    if (clean.length !== 8) return;
    try {
        const r = await fetch(`https://viacep.com.br/ws/${clean}/json/`);
        const d = await r.json();
        if (!d.erro) {
            document.getElementById('func-logradouro').value = d.logradouro || '';
            document.getElementById('func-bairro').value = d.bairro || '';
            document.getElementById('func-cidade').value = d.localidade || '';
            document.getElementById('func-uf').value = d.uf || '';
        }
    } catch(e) { /* CEP não encontrado */ }
}

/**
 * Calcula as diferenças de dados entre o objeto antigo e o novo payload
 * para exibir na auditoria de logs (padrão de alteração).
 */
function obterDiferencas(antigo, novo) {
    if (!antigo) return '';
    let diffs = [];
    const ignore = ['id', 'empresa_id', 'created_at', 'updated_at', 'cargo_id'];
    for (let key in novo) {
        if (ignore.includes(key)) continue;
        let vAntigo = antigo[key];
        let vNovo = novo[key];
        
        // Tratar nulos/undefined
        if (vAntigo === null || vAntigo === undefined) vAntigo = '';
        if (vNovo === null || vNovo === undefined) vNovo = '';
        
        // Se for string, limpar espaços
        if (typeof vAntigo === 'string') vAntigo = vAntigo.trim();
        if (typeof vNovo === 'string') vNovo = vNovo.trim();

        if (String(vAntigo) !== String(vNovo)) {
            let label = key.toUpperCase().replace(/_/g, ' ');
            diffs.push(`${label} de "${vAntigo}" para "${vNovo}"`);
        }
    }
    return diffs.join(' | ');
}

/**
 * Calcula automaticamente a Data de Vencimento do ASO
 * baseado na Data do Exame + Periodicidade (meses).
 * Se a periodicidade não for selecionada, libera o campo para edição manual.
 */
function calcularVencimentoAso() {
    const dataExame    = document.getElementById('aso-data')?.value;
    const periodicidade = parseInt(document.getElementById('aso-periodicidade')?.value || '');
    const vencInput    = document.getElementById('aso-vencimento');
    const autoLabel    = document.getElementById('aso-venc-auto-label');

    if (!vencInput) return;

    if (dataExame && periodicidade) {
        // Calcular: data do exame + N meses
        const d = new Date(dataExame + 'T00:00:00');
        d.setMonth(d.getMonth() + periodicidade);
        vencInput.value = d.toISOString().split('T')[0];
        vencInput.readOnly = true;
        vencInput.style.opacity = '0.7';
        vencInput.style.cursor = 'not-allowed';
        if (autoLabel) autoLabel.textContent = '(auto)';
    } else {
        // Sem periodicidade → campo livre para preenchimento manual
        vencInput.readOnly = false;
        vencInput.style.opacity = '';
        vencInput.style.cursor = '';
        if (autoLabel) autoLabel.textContent = '';
        // Limpar apenas se estava calculado (não limpar se o usuário já digitou manualmente)
        if (!periodicidade) {
            // mantém o valor atual para não perder edição manual
        }
    }
}

// ============================================================
//  CHECKLIST: ESTRELAS
// ============================================================

function buildChecklistScores() {
    const container = document.getElementById('checklist-scores');
    if (!container) return;
    container.innerHTML = CHECKLIST_CRITERIOS.map(c => `
        <div class="score-item">
            <span style="font-size:0.85rem;">${c.label}</span>
            <div class="star-input" id="stars-${c.key}">
                ${[1,2,3,4,5].map(n => `<span class="star-input-btn" data-key="${c.key}" data-val="${n}" onclick="setStarValue('${c.key}',${n})">★</span>`).join('')}
            </div>
        </div>`).join('');
}

function setStarValue(key, val) {
    const container = document.getElementById(`stars-${key}`);
    if (!container) return;
    container.querySelectorAll('.star-input-btn').forEach(btn => {
        btn.classList.toggle('active', parseInt(btn.dataset.val) <= val);
    });
    calcularNotaMedia();
}

function getStarValue(key) {
    const container = document.getElementById(`stars-${key}`);
    if (!container) return 0;
    const active = container.querySelectorAll('.star-input-btn.active');
    return active.length;
}

function calcularNotaMedia() {
    let total = 0; let count = 0;
    CHECKLIST_CRITERIOS.forEach(c => {
        const val = getStarValue(c.key);
        if (val > 0) { total += val; count++; }
    });
    if (count > 0) {
        const media = (total / count).toFixed(1);
        document.getElementById('nota-total-box').style.display = 'block';
        document.getElementById('nota-media-display').textContent = media;
    } else {
        document.getElementById('nota-total-box').style.display = 'none';
    }
}

// ============================================================
//  EXPORTAÇÃO EXCEL
// ============================================================

function exportarExcel(tipo) {
    if (!window.XLSX) { toast('Aguarde o carregamento da biblioteca Excel...', 'error'); return; }
    let data = [], title = 'Funcionarios';
    if (tipo === 'funcionarios' || !tipo) {
        data = dpFuncionarios.map(f => {
            const cargo = dpCargos.find(c => c.id === f.cargo_id);
            return {
                'Matrícula': f.matricula || '',
                'Nome Completo': f.nome_completo || '',
                'Status': labelStatus(f.status) || '',
                'CPF': cleanDigits(f.cpf) || '',
                'RG': cleanAlphaNum(f.rg) || '',
                'Órgão Emissor RG': f.rg_orgao_emissor || '',
                'Data de Nascimento': f.data_nascimento ? new Date(f.data_nascimento + 'T00:00:00').toLocaleDateString('pt-BR') : '',
                'Sexo': f.sexo === 'M' ? 'Masculino' : f.sexo === 'F' ? 'Feminino' : (f.sexo || ''),
                'Estado Civil': f.estado_civil || '',
                'Naturalidade': f.naturalidade || '',
                'Escolaridade': f.escolaridade || '',
                'Nome da Mãe': f.nome_mae || '',
                'Nome do Pai': f.nome_pai || '',
                'Celular': cleanDigits(f.celular) || '',
                'Telefone': cleanDigits(f.telefone) || '',
                'E-mail': f.email || '',
                'Logradouro': f.logradouro || '',
                'Número': f.numero || '',
                'Complemento': f.complemento || '',
                'Bairro': f.bairro || '',
                'Cidade': f.cidade || '',
                'UF': f.uf || '',
                'CEP': cleanDigits(f.cep) || '',
                'Contato de Emergência - Nome': f.emergencia_nome || '',
                'Contato de Emergência - Parentesco': f.emergencia_parentesco || '',
                'Contato de Emergência - Telefone': cleanDigits(f.emergencia_telefone) || '',
                'Cargo': f.cargo_nome || (cargo ? cargo.nome : ''),
                'Setor': f.setor || '',
                'Data de Admissão': f.data_admissao ? new Date(f.data_admissao + 'T00:00:00').toLocaleDateString('pt-BR') : '',
                'Data de Demissão': f.data_demissao ? new Date(f.data_demissao + 'T00:00:00').toLocaleDateString('pt-BR') : '',
                'Tipo de Contrato': f.tipo_contrato || '',
                'Turno': f.turno || '',
                'Horário de Entrada': f.horario_de || '',
                'Horário de Saída': f.horario_ate || '',
                'Salário Base': f.salario ? parseFloat(f.salario) : '',
                'PIS / PASEP': cleanDigits(f.pis_pasep) || '',
                'CTPS Número': f.ctps_numero || '',
                'CTPS Série': f.ctps_serie || '',
                'CTPS UF': f.ctps_uf || '',
                'Tipo de Certidão': f.tipo_certidao || '',
                'Certidão Livro': f.certidao_livro || '',
                'Certidão Folha': f.certidao_folha || '',
                'Certidão Termo': f.certidao_termo || '',
                'Banco': f.banco || '',
                'Agência': f.agencia || '',
                'Conta': f.conta || '',
                'Tipo de Conta': f.tipo_conta || '',
                'Chave PIX': f.chave_pix || '',
                'Observações': f.observacoes || ''
            };
        });
    }
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, title);
    XLSX.writeFile(wb, `FrotaLink_DP_${title}_${new Date().toLocaleDateString('pt-BR').replace(/\//g,'-')}.xlsx`);
    toast('Exportação Excel concluída com sucesso!', 'success');
}

// ============================================================
//  IMPORTAÇÃO DE FUNCIONÁRIOS EM LOTE (MODELO EXPORTAÇÃO)
// ============================================================

let importFuncionariosLote = [];

function abrirModalImportarFuncionarios() {
    importFuncionariosLote = [];
    const fileInput = document.getElementById('import-func-file');
    if (fileInput) fileInput.value = '';
    const fileNameSpan = document.getElementById('import-file-name');
    if (fileNameSpan) fileNameSpan.textContent = 'Nenhum arquivo selecionado';
    
    const previewArea = document.getElementById('import-preview-area');
    if (previewArea) previewArea.style.display = 'none';

    const btnExec = document.getElementById('btn-executar-importacao');
    if (btnExec) btnExec.disabled = true;

    abrirModalPadrao('modal-importar-funcionarios');
    if (window.lucide) lucide.createIcons();
}

function parseExcelValue(val) {
    if (val === null || val === undefined) return '';
    return String(val).trim();
}

function parseExcelDate(val) {
    if (!val && val !== 0) return null;
    if (val instanceof Date) {
        if (!isNaN(val.getTime())) {
            const yyyy = val.getFullYear();
            const mm = String(val.getMonth() + 1).padStart(2, '0');
            const dd = String(val.getDate()).padStart(2, '0');
            return `${yyyy}-${mm}-${dd}`;
        }
        return null;
    }
    if (typeof val === 'number') {
        const jsDate = new Date(Math.round((val - 25569) * 86400 * 1000));
        if (!isNaN(jsDate.getTime())) {
            return jsDate.toISOString().slice(0, 10);
        }
    }
    const str = String(val).trim();
    if (!str) return null;

    if (str.match(/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}$/)) {
        const parts = str.split(/[\/\-]/);
        const day = parts[0].padStart(2, '0');
        const month = parts[1].padStart(2, '0');
        const year = parts[2];
        return `${year}-${month}-${day}`;
    }

    if (str.match(/^\d{4}-\d{2}-\d{2}$/)) {
        return str;
    }

    return null;
}

function normalizarStatus(statusStr) {
    if (!statusStr) return 'ATIVO';
    const s = String(statusStr).trim().toUpperCase();
    if (s.includes('INATIV') || s === 'DESLIGADO') return 'INATIVO';
    if (s.includes('FERIA')) return 'FERIAS';
    if (s.includes('AFAST')) return 'AFASTADO';
    if (s.includes('EXPERIEN')) return 'EXPERIENCIA';
    if (s.includes('AVISO')) return 'AVISO_PREVIO';
    if (s.includes('ATIVO')) return 'ATIVO';
    return 'ATIVO';
}

function normalizarSexo(sexoStr) {
    if (!sexoStr) return null;
    const s = String(sexoStr).trim().toUpperCase();
    if (s.startsWith('M')) return 'M';
    if (s.startsWith('F')) return 'F';
    return null;
}

function processarArquivoImportacao(event) {
    const file = event.target.files[0];
    if (!file) return;

    const fileNameSpan = document.getElementById('import-file-name');
    if (fileNameSpan) fileNameSpan.textContent = file.name;

    if (!window.XLSX) {
        toast('Aguarde o carregamento da biblioteca Excel...', 'error');
        return;
    }

    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array', cellDates: true, cellNF: false, cellText: false });
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            
            const jsonRows = XLSX.utils.sheet_to_json(worksheet, { defval: '', raw: true });

            if (!jsonRows || jsonRows.length === 0) {
                toast('O arquivo selecionado está vazio.', 'warning');
                return;
            }

            importFuncionariosLote = [];
            let validCount = 0;
            let invalidCount = 0;

            const tbody = document.getElementById('import-preview-tbody');
            if (tbody) tbody.innerHTML = '';

            jsonRows.forEach((row, index) => {
                const nomeCompleto = parseExcelValue(row['Nome Completo'] || row['NOME COMPLETO'] || row['Nome'] || row['NOME']);
                const matricula = parseExcelValue(row['Matrícula'] || row['MATRICULA'] || row['Matricula']);
                const cpf = parseExcelValue(row['CPF'] || row['cpf']);
                const rg = parseExcelValue(row['RG'] || row['rg']);
                const rgOrgao = parseExcelValue(row['Órgão Emissor RG'] || row['Orgao Emissor RG'] || row['RG Orgao Emissor']);
                const dataNasc = parseExcelDate(row['Data de Nascimento'] || row['Data Nascimento'] || row['Nascimento']);
                const sexo = normalizarSexo(row['Sexo'] || row['SEXO']);
                const estadoCivil = parseExcelValue(row['Estado Civil'] || row['ESTADO CIVIL']);
                const naturalidade = parseExcelValue(row['Naturalidade']);
                const escolaridade = parseExcelValue(row['Escolaridade']);
                const nomeMae = parseExcelValue(row['Nome da Mãe'] || row['Nome da Mae'] || row['Mae']);
                const nomePai = parseExcelValue(row['Nome do Pai'] || row['Pai']);
                const celular = parseExcelValue(row['Celular']);
                const telefone = parseExcelValue(row['Telefone']);
                const email = parseExcelValue(row['E-mail'] || row['Email'] || row['E-Mail']);
                const logradouro = parseExcelValue(row['Logradouro'] || row['Rua'] || row['Endereco']);
                const numero = parseExcelValue(row['Número'] || row['Numero']);
                const complemento = parseExcelValue(row['Complemento']);
                const bairro = parseExcelValue(row['Bairro']);
                const cidade = parseExcelValue(row['Cidade']);
                const uf = parseExcelValue(row['UF'] || row['Estado']);
                const cep = parseExcelValue(row['CEP'] || row['Cep']);
                const emergNome = parseExcelValue(row['Contato de Emergência - Nome'] || row['Emergencia Nome']);
                const emergParent = parseExcelValue(row['Contato de Emergência - Parentesco'] || row['Emergencia Parentesco']);
                const emergTel = parseExcelValue(row['Contato de Emergência - Telefone'] || row['Emergencia Telefone']);
                
                const cargoStr = parseExcelValue(row['Cargo'] || row['CARGO']);
                let cargoObj = cargoStr ? dpCargos.find(c => c.nome.trim().toLowerCase() === cargoStr.toLowerCase()) : null;
                
                const setor = parseExcelValue(row['Setor'] || row['SETOR']);
                const dataAdmissao = parseExcelDate(row['Data de Admissão'] || row['Data Admissao'] || row['Admissao']);
                const dataDemissao = parseExcelDate(row['Data de Demissão'] || row['Data Demissao'] || row['Demissao']);
                const tipoContrato = parseExcelValue(row['Tipo de Contrato'] || row['Tipo Contrato'] || row['Contrato']);
                const turno = parseExcelValue(row['Turno']);
                const horarioDe = parseExcelValue(row['Horário de Entrada'] || row['Horario Entrada'] || row['Horario De']);
                const horarioAte = parseExcelValue(row['Horário de Saída'] || row['Horario Saida'] || row['Horario Ate']);
                
                const rawSalario = row['Salário Base'] || row['Salario Base'] || row['Salário'] || row['Salario'];
                let salarioNum = null;
                if (rawSalario !== '' && rawSalario !== null && rawSalario !== undefined) {
                    const parsed = parseFloat(String(rawSalario).replace('R$', '').replace(/\./g, '').replace(',', '.').trim());
                    if (!isNaN(parsed)) salarioNum = parsed;
                }

                const statusNorm = normalizarStatus(row['Status'] || row['STATUS']);
                const pis = parseExcelValue(row['PIS / PASEP'] || row['PIS/PASEP'] || row['PIS'] || row['Pasep']);
                const ctpsNum = parseExcelValue(row['CTPS Número'] || row['CTPS Numero'] || row['CTPS']);
                const ctpsSerie = parseExcelValue(row['CTPS Série'] || row['CTPS Serie']);
                const ctpsUf = parseExcelValue(row['CTPS UF']);
                const tipoCertidao = parseExcelValue(row['Tipo de Certidão'] || row['Tipo Certidao']);
                const certidaoLivro = parseExcelValue(row['Certidão Livro'] || row['Certidao Livro']);
                const certidaoFolha = parseExcelValue(row['Certidão Folha'] || row['Certidao Folha']);
                const certidaoTermo = parseExcelValue(row['Certidão Termo'] || row['Certidao Termo']);
                const banco = parseExcelValue(row['Banco']);
                const agencia = parseExcelValue(row['Agência'] || row['Agencia']);
                const conta = parseExcelValue(row['Conta']);
                const tipoConta = parseExcelValue(row['Tipo de Conta'] || row['Tipo Conta']);
                const chavePix = parseExcelValue(row['Chave PIX'] || row['Chave Pix'] || row['PIX']);
                const observacoes = parseExcelValue(row['Observações'] || row['Observacoes'] || row['Obs']);

                let erros = [];
                if (!nomeCompleto) {
                    erros.push('Nome Completo é obrigatório');
                }

                const isValid = erros.length === 0;
                if (isValid) validCount++; else invalidCount++;

                const payload = {
                    empresa_id: empresaId,
                    nome_completo: nomeCompleto,
                    matricula: matricula || null,
                    cpf: cleanDigits(cpf),
                    rg: cleanAlphaNum(rg),
                    rg_orgao_emissor: rgOrgao || null,
                    data_nascimento: dataNasc || null,
                    sexo: sexo || null,
                    estado_civil: estadoCivil || null,
                    naturalidade: naturalidade || null,
                    escolaridade: escolaridade || null,
                    nome_mae: nomeMae || null,
                    nome_pai: nomePai || null,
                    celular: cleanDigits(celular),
                    telefone: cleanDigits(telefone),
                    email: email || null,
                    logradouro: logradouro || null,
                    numero: numero || null,
                    complemento: complemento || null,
                    bairro: bairro || null,
                    cidade: cidade || null,
                    uf: uf || null,
                    cep: cleanDigits(cep),
                    emergencia_nome: emergNome || null,
                    emergencia_parentesco: emergParent || null,
                    emergencia_telefone: cleanDigits(emergTel),
                    cargo_id: cargoObj ? cargoObj.id : null,
                    cargo_nome: cargoObj ? cargoObj.nome : (cargoStr || null),
                    setor: setor || null,
                    data_admissao: dataAdmissao || null,
                    data_demissao: dataDemissao || null,
                    tipo_contrato: tipoContrato || null,
                    turno: turno || null,
                    horario_de: horarioDe || null,
                    horario_ate: horarioAte || null,
                    salario: salarioNum,
                    status: statusNorm,
                    pis_pasep: cleanDigits(pis),
                    ctps_numero: ctpsNum || null,
                    ctps_serie: ctpsSerie || null,
                    ctps_uf: ctpsUf || null,
                    tipo_certidao: tipoCertidao || null,
                    certidao_livro: certidaoLivro || null,
                    certidao_folha: certidaoFolha || null,
                    certidao_termo: certidaoTermo || null,
                    banco: banco || null,
                    agencia: agencia || null,
                    conta: conta || null,
                    tipo_conta: tipoConta || null,
                    chave_pix: chavePix || null,
                    observacoes: observacoes || null,
                    updated_at: new Date().toISOString()
                };

                importFuncionariosLote.push({
                    index: index + 1,
                    isValid,
                    erros,
                    payload
                });

                if (index < 100 && tbody) {
                    const tr = document.createElement('tr');
                    tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
                    tr.style.background = isValid ? 'transparent' : 'rgba(239, 68, 68, 0.1)';
                    
                    tr.innerHTML = `
                        <td style="padding:8px 12px;">${index + 1}</td>
                        <td style="padding:8px 12px; font-weight:600; color:${isValid ? '#f8fafc' : '#fca5a5'};">${nomeCompleto || '—'}</td>
                        <td style="padding:8px 12px;">${cpf || '—'}</td>
                        <td style="padding:8px 12px;">${cargoObj ? cargoObj.nome : (cargoStr || '—')}</td>
                        <td style="padding:8px 12px;">${dataAdmissao ? new Date(dataAdmissao + 'T00:00:00').toLocaleDateString('pt-BR') : '—'}</td>
                        <td style="padding:8px 12px;">${salarioNum ? `R$ ${salarioNum.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : '—'}</td>
                        <td style="padding:8px 12px;"><span class="badge badge-${statusNorm.toLowerCase()}">${statusNorm}</span></td>
                        <td style="padding:8px 12px; font-size:0.75rem;">
                            ${isValid ? '<span style="color:#4ade80; font-weight:700;">✓ Válido</span>' : `<span style="color:#ef4444; font-weight:700;">✕ ${erros.join(', ')}</span>`}
                        </td>
                    `;
                    tbody.appendChild(tr);
                }
            });

            const badgesArea = document.getElementById('import-badges');
            if (badgesArea) {
                badgesArea.innerHTML = `
                    <span style="background: rgba(59, 130, 246, 0.15); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.3); padding: 4px 8px; border-radius: 6px; font-weight: 700;">Total: ${jsonRows.length}</span>
                    <span style="background: rgba(34, 197, 94, 0.15); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.3); padding: 4px 8px; border-radius: 6px; font-weight: 700;">Válidos: ${validCount}</span>
                    ${invalidCount > 0 ? `<span style="background: rgba(239, 68, 68, 0.15); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.3); padding: 4px 8px; border-radius: 6px; font-weight: 700;">Inválidos: ${invalidCount}</span>` : ''}
                `;
            }

            const previewArea = document.getElementById('import-preview-area');
            if (previewArea) previewArea.style.display = 'block';

            const btnExec = document.getElementById('btn-executar-importacao');
            if (btnExec) btnExec.disabled = validCount === 0;

            if (validCount > 0) {
                toast(`${validCount} funcionário(s) pronto(s) para importação.`, 'info');
            } else {
                toast('Nenhum funcionário válido encontrado no arquivo.', 'error');
            }

        } catch (err) {
            console.error('Erro ao ler planilha de importação:', err);
            toast('Erro ao processar o arquivo Excel: ' + err.message, 'error');
        }
    };
    reader.readAsArrayBuffer(file);
}

async function executarImportacaoFuncionarios() {
    const validItems = importFuncionariosLote.filter(item => item.isValid);
    if (!validItems.length) {
        toast('Nenhum funcionário válido para importar.', 'error');
        return;
    }

    const confirmMessage = `Deseja cadastrar em lote ${validItems.length} funcionário(s)?`;
    if (!confirm(confirmMessage)) return;

    const btnExec = document.getElementById('btn-executar-importacao');
    if (btnExec) {
        btnExec.disabled = true;
        btnExec.innerHTML = `<i data-lucide="loader" class="spin"></i> Importando...`;
    }

    try {
        const payloads = validItems.map(item => item.payload);
        
        const BATCH_SIZE = 50;
        let sucessos = 0;
        let errosBatch = 0;

        for (let i = 0; i < payloads.length; i += BATCH_SIZE) {
            const chunk = payloads.slice(i, i + BATCH_SIZE);
            const { data, error } = await sb.from('dp_funcionarios').insert(chunk);
            if (error) {
                console.error('Erro ao inserir lote:', error);
                errosBatch += chunk.length;
            } else {
                sucessos += chunk.length;
            }
        }

        if (sucessos > 0) {
            registrarLog('dp', 'INCLUSÃO', `DETALHE: Importação em lote de ${sucessos} funcionário(s) via Excel.`);
            toast(`${sucessos} funcionário(s) cadastrado(s) com sucesso!`, 'success');
        }

        if (errosBatch > 0) {
            toast(`Ocorreram falhas na inserção de ${errosBatch} registros.`, 'error');
        }

        fecharModal('modal-importar-funcionarios');
        await loadFuncionarios();
        populateFuncSelects();
        renderFuncionarios();
        renderDashboard();

    } catch (err) {
        console.error('Erro na importação em lote:', err);
        toast('Erro ao executar importação: ' + err.message, 'error');
    } finally {
        if (btnExec) {
            btnExec.disabled = false;
            btnExec.innerHTML = `<i data-lucide="check-circle"></i> Confirmar Importação em Lote`;
        }
    }
}

// ============================================================
//  VALIDAÇÃO DE FORMULÁRIO (DESTAQUE EM VERMELHO)
// ============================================================

function validarCamposObrigatorios(containerId, campos) {
    const container = document.getElementById(containerId);
    if (container) {
        container.querySelectorAll('.input-error').forEach(el => el.classList.remove('input-error'));
    }

    let temErro = false;
    let primeiroCampoErro = null;
    const faltantes = [];

    campos.forEach(item => {
        const id = typeof item === 'string' ? item : item.id;
        const label = typeof item === 'object' ? item.label : null;
        const el = document.getElementById(id);
        if (!el) return;

        const val = el.value ? String(el.value).trim() : '';
        if (!val) {
            temErro = true;
            el.classList.add('input-error');
            if (label) faltantes.push(label);
            if (!primeiroCampoErro) primeiroCampoErro = el;

            const removerErro = () => el.classList.remove('input-error');
            el.addEventListener('input', removerErro, { once: true });
            el.addEventListener('change', removerErro, { once: true });
        }
    });

    if (temErro && primeiroCampoErro) {
        primeiroCampoErro.focus();
        primeiroCampoErro.scrollIntoView({ behavior: 'smooth', block: 'center' });

        if (faltantes.length > 0) {
            toast(`Preencha o(s) campo(s) obrigatório(s): ${faltantes.join(', ')}`, 'error');
        } else {
            toast('Preencha os campos obrigatórios destacados em vermelho.', 'error');
        }
    }

    return !temErro;
}

// ============================================================
//  HELPERS: FORMATAÇÃO E LABELS
// ============================================================

function formatDate(d) {
    if (!d) return '<span style="color:var(--text-muted)">—</span>';
    try {
        const dt = new Date(d + 'T00:00:00');
        return dt.toLocaleDateString('pt-BR');
    } catch { return d; }
}

function formatBirthday(d) {
    if (!d) return '<span style="color:var(--text-muted)">—</span>';
    const dt = new Date(d + 'T00:00:00');
    const hoje = new Date();
    const isHoje = dt.getDate() === hoje.getDate() && dt.getMonth() === hoje.getMonth();
    return `${dt.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit' })}${isHoje ? ' 🎂' : ''}`;
}

function labelStatus(s) {
    const m = { ATIVO: 'Ativo', FERIAS: 'Em Férias', AFASTADO: 'Afastado', DESLIGADO: 'Desligado' };
    return m[s] || s || '—';
}
function labelAsoTipo(t) {
    const m = { ADMISSIONAL: 'Admissional', PERIODICO: 'Periódico', MUDANCA_FUNCAO: 'Mudança Função', RETORNO_TRABALHO: 'Retorno Trab.', DEMISSIONAL: 'Demissional' };
    return m[t] || t || '—';
}
function labelAsoResultado(r) {
    const m = { APTO: 'Apto', INAPTO: 'Inapto', APTO_COM_RESTRICOES: 'Apto c/ Rest.' };
    return m[r] || r || '—';
}
function labelFeriasStatus(s) {
    const m = { AQUISITIVO: 'Aquisitivo', PROGRAMADA: 'Programada', EM_GOZO: 'Em Gozo', CONCLUIDA: 'Concluída', VENCIDA: 'Vencida' };
    return m[s] || s || '—';
}
function labelPontoTipo(t) {
    const m = { FALTA: 'Falta', ATRASO: 'Atraso', HORA_EXTRA: 'Hora Extra', SAIDA_ANTECIPADA: 'Saída Antecipada' };
    return m[t] || t || '—';
}
function labelAtestadoTipo(t) {
    const m = { ATESTADO_MEDICO: 'Atestado Médico', AFASTAMENTO_INSS: 'Afastamento INSS', ACIDENTE_TRABALHO: 'Acidente Trabalho', LICENCA_MATERNIDADE: 'Lic. Maternidade', LICENCA_PATERNIDADE: 'Lic. Paternidade', OUTROS: 'Outros' };
    return m[t] || t || '—';
}
function labelBeneficioTipo(t) {
    const m = { VT: 'Vale Transporte', VA: 'Vale Alimentação', VR: 'Vale Refeição', PLANO_SAUDE: 'Plano de Saúde', PLANO_ODONTO: 'Plano Odonto', SEGURO_VIDA: 'Seguro de Vida', OUTROS: 'Outros' };
    return m[t] || t || '—';
}

function getVencStatus(dateStr) {
    if (!dateStr) return { cls: '', label: '—' };
    const hoje = new Date(); hoje.setHours(0,0,0,0);
    const em30 = new Date(hoje); em30.setDate(hoje.getDate() + 30);
    const d = new Date(dateStr + 'T00:00:00');
    if (d < hoje) return { cls: 'badge-vencido', label: 'Vencido' };
    if (d <= em30) return { cls: 'badge-afastado', label: 'Vencendo' };
    return { cls: 'badge-ok', label: 'OK' };
}

function getNota(nota) {
    const n = parseFloat(nota) || 0;
    if (n >= 4) return { color: '#34d399' };
    if (n >= 3) return { color: '#fcd34d' };
    return { color: '#f87171' };
}

// ============================================================
//  TOAST
// ============================================================

function toast(msg, tipo = 'info') {
    const el = document.getElementById('dp-toast');
    const msgEl = document.getElementById('dp-toast-msg');
    if (!el || !msgEl) return;
    msgEl.textContent = msg;
    el.className = `show ${tipo}`;
    const iconEl = el.querySelector('i[data-lucide]');
    if (iconEl) {
        const icons = { success: 'check-circle', error: 'x-circle', info: 'info' };
        iconEl.setAttribute('data-lucide', icons[tipo] || 'info');
        iconEl.style.color = tipo === 'success' ? '#34d399' : tipo === 'error' ? '#f87171' : '#38bdf8';
        lucide.createIcons();
    }
    clearTimeout(window._dpToastTimer);
    window._dpToastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

/**
 * Injeta dinamicamente as dicas textuais de atalhos de teclado nos botões
 * (F2 para Novo, Ctrl+Enter para Salvar, Esc para Fechar/Cancelar)
 */
function injetarIndicadoresAtalhos() {
    // 1. Botões de Nova Ação (Cabeçalhos de Seções e Cabeçalho Geral)
    const botoesNovo = document.querySelectorAll('.section-header button.btn-primary, .page-actions button.btn-primary');
    botoesNovo.forEach(btn => {
        const textNodes = Array.from(btn.childNodes).filter(node => node.nodeType === Node.TEXT_NODE);
        const textContent = textNodes.map(n => n.textContent.trim()).join(' ');
        if (textContent && !textContent.includes('[F2]')) {
            const lastTextNode = textNodes[textNodes.length - 1];
            if (lastTextNode) {
                lastTextNode.textContent = ` ${lastTextNode.textContent.trim()} [F2]`;
            } else {
                btn.appendChild(document.createTextNode(' [F2]'));
            }
            btn.setAttribute('title', 'Atalho: F2');
        }
    });

    // 2. Botões de Salvar nos Modais
    const botoesSalvar = document.querySelectorAll('.dp-modal-overlay .btn-save');
    botoesSalvar.forEach(btn => {
        const textNodes = Array.from(btn.childNodes).filter(node => node.nodeType === Node.TEXT_NODE);
        const textContent = textNodes.map(n => n.textContent.trim()).join(' ');
        if (textContent && !textContent.includes('[Ctrl+Enter]')) {
            const lastTextNode = textNodes[textNodes.length - 1];
            if (lastTextNode) {
                lastTextNode.textContent = ` ${lastTextNode.textContent.trim()} [Ctrl+Enter]`;
            } else {
                btn.appendChild(document.createTextNode(' [Ctrl+Enter]'));
            }
            btn.setAttribute('title', 'Atalho: Ctrl + Enter');
        }
    });

    // 3. Botões de Cancelar/Fechar nos Modais
    const botoesCancelar = document.querySelectorAll('.dp-modal-overlay button.btn-secondary, .dp-modal-overlay button.btn-danger');
    botoesCancelar.forEach(btn => {
        const textNodes = Array.from(btn.childNodes).filter(node => node.nodeType === Node.TEXT_NODE);
        const textContent = textNodes.map(n => n.textContent.trim()).join(' ');
        if (textContent && (textContent.toLowerCase().includes('cancelar') || textContent.toLowerCase().includes('fechar')) && !textContent.includes('[Esc]')) {
            const lastTextNode = textNodes[textNodes.length - 1];
            if (lastTextNode) {
                lastTextNode.textContent = ` ${lastTextNode.textContent.trim()} [Esc]`;
            } else {
                btn.appendChild(document.createTextNode(' [Esc]'));
            }
            btn.setAttribute('title', 'Atalho: Esc');
        }
    });

    // 4. Fechar "X" no topo dos modais
    const botoesX = document.querySelectorAll('.dp-modal-overlay .modal-close');
    botoesX.forEach(btn => {
        });
}

// ============================================================
//  MÓDULO: ESTOQUE DE EPI & UNIFORMES
// ============================================================

function aoSelecionarEpiEstoque() {
    const itemId = v('epi-estoque-id');
    const item = dpEstoqueItens.find(i => i.id === itemId);
    if (item) {
        document.getElementById('epi-nome').value = item.nome;
        document.getElementById('epi-ca').value = item.ca_numero || '';
        document.getElementById('epi-ca-venc').value = item.ca_vencimento || '';
        document.getElementById('epi-fabricante').value = item.fabricante || '';
    } else {
        document.getElementById('epi-nome').value = '';
        document.getElementById('epi-ca').value = '';
        document.getElementById('epi-ca-venc').value = '';
        document.getElementById('epi-fabricante').value = '';
    }
}

function aoSelecionarUniformeEstoque() {
    const itemId = v('unif-estoque-id');
    const item = dpEstoqueItens.find(i => i.id === itemId);
    if (item) {
        document.getElementById('unif-item').value = item.nome;
        document.getElementById('unif-tamanho').value = item.tamanho || '';
    } else {
        document.getElementById('unif-item').value = '';
        document.getElementById('unif-tamanho').value = '';
    }
}

function renderEstoque() {
    const search = (document.getElementById('estoque-search')?.value || '').toLowerCase();
    const filterTipo = document.getElementById('estoque-filter-tipo')?.value || '';
    const filterAlerta = document.getElementById('estoque-filter-alerta')?.value || '';

    let list = dpEstoqueItens.filter(i => {
        const s = `${i.nome} ${i.fabricante || ''}`.toLowerCase();
        if (search && !s.includes(search)) return false;
        if (filterTipo && i.tipo !== filterTipo) return false;
        
        const isCritico = i.quantidade_atual < i.quantidade_minima;
        if (filterAlerta === 'critico' && !isCritico) return false;
        if (filterAlerta === 'ok' && isCritico) return false;
        
        return true;
    });

    list = semanticSort(list, sorts.estoque);
    const { page, total } = paginate('estoque', list.length);
    const slice = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    const tbody = document.getElementById('estoque-tbody');
    if (slice.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="table-empty"><i data-lucide="boxes" style="display:block;margin:0 auto 0.5rem;width:32px;height:32px;"></i>Nenhum item em estoque</td></tr>`;
        lucide.createIcons(); return;
    }

    tbody.innerHTML = slice.map(i => {
        const isCritico = i.quantidade_atual < i.quantidade_minima;
        const statusBadge = isCritico 
            ? '<span class="badge badge-vencido">⚠️ Reposição</span>' 
            : '<span class="badge badge-ok">OK</span>';
            
        let detail = '—';
        if (i.tipo === 'EPI') {
            detail = i.ca_numero ? `CA: ${i.ca_numero}` : '—';
        } else {
            const parts = [i.tamanho ? `Tam: ${i.tamanho}` : '', i.cor ? `Cor: ${i.cor}` : '', i.condicao ? `Estado: ${i.condicao}` : ''].filter(Boolean);
            detail = parts.length > 0 ? parts.join(' | ') : '—';
        }

        return `
            <tr ${isCritico ? 'style="background:rgba(239,68,68,0.02);"' : ''}>
                <td data-label="Tipo"><span class="badge ${i.tipo === 'EPI' ? 'badge-info' : 'badge-purple'}">${i.tipo}</span></td>
                <td data-label="Nome do Item" style="font-weight:600;">${i.nome}</td>
                <td data-label="Detalhe">${detail}</td>
                <td data-label="Fabricante">${i.fabricante || '<span style="color:var(--text-muted)">—</span>'}</td>
                <td data-label="Qtd Atual" style="font-weight:700; color:${isCritico?'var(--danger)':'var(--success)'};">${i.quantidade_atual}</td>
                <td data-label="Qtd Mínima">${i.quantidade_minima}</td>
                <td data-label="Status">${statusBadge}</td>
                <td data-label="Ações" style="white-space:nowrap;">
                    <button class="btn-icon" onclick="editarEstoqueItem('${i.id}')" title="Editar"><i data-lucide="pencil"></i></button>
                    <button class="btn-icon danger" onclick="deletarRegistro('estoque_item','${i.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
                </td>
            </tr>`;
    }).join('');

    renderPagination('estoque-pagination', 'estoque-page-info', page, total, list.length, 'renderEstoque');
    lucide.createIcons();
}

function toggleCamposEstoqueItem() {
    const tipo = document.getElementById('est-item-tipo')?.value;
    const unifWrap = document.getElementById('est-item-uniforme-wrap');
    const epiFields = document.querySelectorAll('.est-item-epi-fields');
    if (tipo === 'UNIFORME') {
        if (unifWrap) unifWrap.style.display = 'block';
        epiFields.forEach(el => el.style.display = 'none');
        if (document.querySelectorAll('.variacao-row').length === 0) {
            adicionarLinhaVariacao();
        }
    } else {
        if (unifWrap) unifWrap.style.display = 'none';
        epiFields.forEach(el => el.style.display = 'flex');
    }
}

function adicionarLinhaVariacao(tam = '', cor = '', cond = 'NOVO') {
    const container = document.getElementById('container-variacoes');
    if (!container) return;
    const idx = Date.now() + Math.random().toString(36).substr(2, 4);
    const row = document.createElement('div');
    row.className = 'variacao-row';
    row.style.cssText = 'display:grid; grid-template-columns: 1fr 1fr 1.2fr auto; gap:0.5rem; align-items:end; background:rgba(15,23,42,0.4); padding:0.6rem; border-radius:8px; border:1px solid rgba(255,255,255,0.06);';
    row.innerHTML = `
        <div class="form-group" style="margin:0;">
            <label style="font-size:0.7rem;">Tamanho</label>
            <input type="text" class="var-tamanho" value="${tam}" placeholder="Ex: P, M, G, 40...">
        </div>
        <div class="form-group" style="margin:0;">
            <label style="font-size:0.7rem;">Cor</label>
            <input type="text" class="var-cor" value="${cor}" placeholder="Ex: Preta, Azul...">
        </div>
        <div class="form-group" style="margin:0;">
            <label style="font-size:0.7rem;">Condição / Estado</label>
            <select class="var-condicao">
                <option value="NOVO" ${cond==='NOVO'?'selected':''}>Novo</option>
                <option value="USADO_BOM" ${cond==='USADO_BOM'?'selected':''}>Usado - Bom Estado</option>
                <option value="SEMI_NOVO" ${cond==='SEMI_NOVO'?'selected':''}>Semi-Novo</option>
                <option value="RESERVADO" ${cond==='RESERVADO'?'selected':''}>Reservado</option>
            </select>
        </div>
        <button type="button" class="btn-icon danger" onclick="removerLinhaVariacao(this)" title="Remover variação" style="margin-bottom:2px;">
            <i data-lucide="trash-2"></i>
        </button>
    `;
    container.appendChild(row);
    lucide.createIcons();
}

function removerLinhaVariacao(btn) {
    const rows = document.querySelectorAll('.variacao-row');
    if (rows.length <= 1) {
        toast('É necessário pelo menos uma variação para o uniforme.', 'warning');
        return;
    }
    btn.closest('.variacao-row').remove();
}

function resetarLinhasVariacao() {
    const container = document.getElementById('container-variacoes');
    if (container) container.innerHTML = '';
}

function abrirModalEstoqueItem() {
    editIds.estoque_item = null;
    document.getElementById('modal-estoque-item-title').textContent = 'Novo Item no Catálogo';
    document.getElementById('est-item-tipo').value = 'EPI';
    document.getElementById('est-item-nome').value = '';
    document.getElementById('est-item-ca').value = '';
    document.getElementById('est-item-ca-venc').value = '';
    document.getElementById('est-item-fabricante').value = '';
    document.getElementById('est-item-minimo').value = '5';
    
    const btnAddVar = document.getElementById('btn-add-variacao');
    if (btnAddVar) btnAddVar.style.display = 'inline-flex';

    resetarLinhasVariacao();
    toggleCamposEstoqueItem();
    abrirModalPadrao('modal-estoque-item');
    lucide.createIcons();
}

function editarEstoqueItem(id) {
    const item = dpEstoqueItens.find(i => i.id === id);
    if (!item) return;
    
    editIds.estoque_item = id;
    document.getElementById('modal-estoque-item-title').textContent = 'Editar Item do Catálogo';
    document.getElementById('est-item-tipo').value = item.tipo;
    document.getElementById('est-item-nome').value = item.nome;
    document.getElementById('est-item-ca').value = item.ca_numero || '';
    document.getElementById('est-item-ca-venc').value = item.ca_vencimento || '';
    document.getElementById('est-item-fabricante').value = item.fabricante || '';
    document.getElementById('est-item-minimo').value = item.quantidade_minima || 0;
    
    const btnAddVar = document.getElementById('btn-add-variacao');
    if (btnAddVar) btnAddVar.style.display = 'none';

    resetarLinhasVariacao();
    if (item.tipo === 'UNIFORME') {
        adicionarLinhaVariacao(item.tamanho || '', item.cor || '', item.condicao || 'NOVO');
    }
    
    toggleCamposEstoqueItem();
    abrirModalPadrao('modal-estoque-item');
    lucide.createIcons();
}

function abrirModalEstoqueMov() {
    document.getElementById('est-mov-item-id').value = '';
    document.getElementById('est-mov-qtd').value = '';
    document.getElementById('est-mov-motivo').value = 'Compra';
    document.getElementById('est-mov-resp').value = '';
    
    abrirModalPadrao('modal-estoque-mov');
}

async function salvarEstoqueItem() {
    const tipo = v('est-item-tipo');
    const nome = v('est-item-nome');
    const fabricante = v('est-item-fabricante');
    const minimo = parseInt(v('est-item-minimo')) || 0;
    
    if (!nome) {
        toast('O nome do item é obrigatório.', 'error');
        return;
    }
    
    try {
        let error;
        if (editIds.estoque_item) {
            // Edição de um item individual existente
            const varRow = document.querySelector('.variacao-row');
            const tamanho = tipo === 'UNIFORME' ? (varRow?.querySelector('.var-tamanho')?.value || null) : null;
            const cor = tipo === 'UNIFORME' ? (varRow?.querySelector('.var-cor')?.value || null) : null;
            const condicao = tipo === 'UNIFORME' ? (varRow?.querySelector('.var-condicao')?.value || 'NOVO') : null;

            const payload = {
                empresa_id: empresaId,
                tipo,
                nome,
                tamanho,
                cor,
                condicao,
                ca_numero: tipo === 'EPI' ? v('est-item-ca') : null,
                ca_vencimento: tipo === 'EPI' && v('est-item-ca-venc') ? v('est-item-ca-venc') : null,
                fabricante,
                quantidade_minima: minimo,
                updated_at: new Date()
            };

            const { error: err } = await sb.from('dp_estoque_itens')
                .update(payload)
                .eq('id', editIds.estoque_item);
            error = err;
        } else if (tipo === 'UNIFORME') {
            // Cadastro de novo uniforme -> pode gerar múltiplos registros por variação
            const varRows = document.querySelectorAll('.variacao-row');
            const itemsToInsert = [];
            
            varRows.forEach(row => {
                const tamanho = row.querySelector('.var-tamanho')?.value || null;
                const cor = row.querySelector('.var-cor')?.value || null;
                const condicao = row.querySelector('.var-condicao')?.value || 'NOVO';

                itemsToInsert.push({
                    empresa_id: empresaId,
                    tipo: 'UNIFORME',
                    nome,
                    tamanho,
                    cor,
                    condicao,
                    fabricante,
                    quantidade_atual: 0,
                    quantidade_minima: minimo,
                    updated_at: new Date()
                });
            });

            if (itemsToInsert.length === 0) {
                toast('Adicione pelo menos uma variação para o uniforme.', 'warning');
                return;
            }

            const { error: err } = await sb.from('dp_estoque_itens').insert(itemsToInsert);
            error = err;
        } else {
            // Cadastro de novo EPI
            const payload = {
                empresa_id: empresaId,
                tipo: 'EPI',
                nome,
                ca_numero: v('est-item-ca'),
                ca_vencimento: v('est-item-ca-venc') || null,
                fabricante,
                quantidade_atual: 0,
                quantidade_minima: minimo,
                updated_at: new Date()
            };

            const { error: err } = await sb.from('dp_estoque_itens').insert([payload]);
            error = err;
        }
        
        if (error) throw error;
        
        toast(editIds.estoque_item ? 'Item salvo com sucesso!' : 'Itens/Variações cadastrados com sucesso no catálogo!', 'success');
        fecharModal('modal-estoque-item', true);
        await loadEstoqueItens();
        populateEstoqueSelects();
        renderEstoque();
    } catch (err) {
        console.error('[DP estoque] Erro ao salvar:', err);
        toast('Erro ao salvar item: ' + (err.message || ''), 'error');
    }
}

async function salvarEstoqueMov() {
    const itemId = v('est-mov-item-id');
    const qtd = parseInt(v('est-mov-qtd'));
    const motivo = v('est-mov-motivo');
    const resp = v('est-mov-resp');
    
    if (!itemId) {
        toast('Selecione o item do estoque.', 'error');
        return;
    }
    if (isNaN(qtd) || qtd <= 0) {
        toast('A quantidade deve ser maior que zero.', 'error');
        return;
    }
    
    const item = dpEstoqueItens.find(i => i.id === itemId);
    if (!item) return;
    
    const payload = {
        empresa_id: empresaId,
        item_id: itemId,
        tipo: 'ENTRADA',
        quantidade: qtd,
        motivo,
        responsavel: resp,
        data: new Date()
    };
    
    try {
        // 1. Inserir movimentação
        const { error: errMov } = await sb.from('dp_estoque_movimentacoes').insert([payload]);
        if (errMov) throw errMov;
        
        // 2. Atualizar saldo
        const novoSaldo = (item.quantidade_atual || 0) + qtd;
        const { error: errItem } = await sb.from('dp_estoque_itens')
            .update({ quantidade_atual: novoSaldo, updated_at: new Date() })
            .eq('id', itemId);
        if (errItem) throw errItem;
        
        toast('Entrada registrada com sucesso!', 'success');
        fecharModal('modal-estoque-mov', true);
        
        await loadEstoqueItens();
        await loadEstoqueMovs();
        populateEstoqueSelects();
        renderEstoque();
        renderDashboard(); // Atualiza alertas no dashboard se houver
    } catch (err) {
        console.error('[DP estoque] Erro na entrada:', err);
        toast('Erro ao registrar entrada: ' + (err.message || ''), 'error');
    }
}

async function processarMovimentacaoEstoque(tipoItem, oldRecord, newPayload) {
    const isEpi = tipoItem === 'epi';
    const selectId = isEpi ? 'epi-estoque-id' : 'unif-estoque-id';
    const itemId = v(selectId);
    
    if (!itemId) return true; // Se não estiver vinculado ao estoque, ignora
    
    const item = dpEstoqueItens.find(i => i.id === itemId);
    if (!item) return true;
    
    const newQty = parseInt(isEpi ? newPayload.quantidade : newPayload.quantidade) || 1;
    
    // Obter funcionário
    const funcObj = dpFuncionarios.find(f => f.id === newPayload.funcionario_id);
    const funcNome = funcObj ? funcObj.nome_completo : 'Funcionário';
    
    if (oldRecord) {
        // EDIÇÃO
        const oldQty = parseInt(oldRecord.quantidade) || 1;
        const oldItemName = isEpi ? oldRecord.nome_epi : oldRecord.item;
        
        // Achar o item de estoque antigo
        const oldItem = dpEstoqueItens.find(i => i.tipo === (isEpi ? 'EPI' : 'UNIFORME') && i.nome === oldItemName && (!isEpi ? i.tamanho === oldRecord.tamanho : true));
        
        if (oldItem && oldItem.id !== item.id) {
            // Mudou de item! Reverte o antigo e debita o novo
            // 1. Reverter antigo (adicionar de volta)
            const { error: errOldItem } = await sb.from('dp_estoque_itens')
                .update({ quantidade_atual: (oldItem.quantidade_atual || 0) + oldQty })
                .eq('id', oldItem.id);
            if (errOldItem) throw errOldItem;
            
            await sb.from('dp_estoque_movimentacoes').insert([{
                empresa_id: empresaId,
                item_id: oldItem.id,
                tipo: 'ESTORNO',
                quantidade: oldQty,
                motivo: `Retorno por alteração de entrega para ${funcNome}`,
                data: new Date()
            }]);
            
            // 2. Debitar o novo
            if ((item.quantidade_atual || 0) < newQty) {
                toast(`Estoque insuficiente do novo item! Saldo: ${item.quantidade_atual}`, 'error');
                return false;
            }
            
            const { error: errNewItem } = await sb.from('dp_estoque_itens')
                .update({ quantidade_atual: (item.quantidade_atual || 0) - newQty })
                .eq('id', item.id);
            if (errNewItem) throw errNewItem;
            
            await sb.from('dp_estoque_movimentacoes').insert([{
                empresa_id: empresaId,
                item_id: item.id,
                tipo: 'SAIDA',
                quantidade: newQty,
                funcionario_id: newPayload.funcionario_id,
                motivo: `Entrega para ${funcNome}`,
                data: new Date()
            }]);
        } else {
            // Item continua o mesmo, só ajusta a diferença de quantidade
            const diff = newQty - oldQty;
            if (diff > 0) {
                // Quer mais itens, checa se tem saldo
                if ((item.quantidade_atual || 0) < diff) {
                    toast(`Estoque insuficiente! Saldo: ${item.quantidade_atual}, Necessário adicional: ${diff}`, 'error');
                    return false;
                }
                const { error: errItem } = await sb.from('dp_estoque_itens')
                    .update({ quantidade_atual: (item.quantidade_atual || 0) - diff })
                    .eq('id', item.id);
                if (errItem) throw errItem;
                
                await sb.from('dp_estoque_movimentacoes').insert([{
                    empresa_id: empresaId,
                    item_id: item.id,
                    tipo: 'SAIDA',
                    quantidade: diff,
                    funcionario_id: newPayload.funcionario_id,
                    motivo: `Ajuste de quantidade entrega para ${funcNome}`,
                    data: new Date()
                }]);
            } else if (diff < 0) {
                // Entregou a menos, devolve a diferença pro estoque
                const devolver = Math.abs(diff);
                const { error: errItem } = await sb.from('dp_estoque_itens')
                    .update({ quantidade_atual: (item.quantidade_atual || 0) + devolver })
                    .eq('id', item.id);
                if (errItem) throw errItem;
                
                await sb.from('dp_estoque_movimentacoes').insert([{
                    empresa_id: empresaId,
                    item_id: item.id,
                    tipo: 'ESTORNO',
                    quantidade: devolver,
                    motivo: `Estorno por ajuste de entrega para ${funcNome}`,
                    data: new Date()
                }]);
            }
        }
    } else {
        // NOVO REGISTRO: Debita a quantidade entregue
        if ((item.quantidade_atual || 0) < newQty) {
            toast(`Estoque insuficiente! Saldo atual: ${item.quantidade_atual}`, 'error');
            return false;
        }
        
        const { error: errItem } = await sb.from('dp_estoque_itens')
            .update({ quantidade_atual: (item.quantidade_atual || 0) - newQty })
            .eq('id', item.id);
        if (errItem) throw errItem;
        
        await sb.from('dp_estoque_movimentacoes').insert([{
            empresa_id: empresaId,
            item_id: item.id,
            tipo: 'SAIDA',
            quantidade: newQty,
            funcionario_id: newPayload.funcionario_id,
            motivo: `Entrega para ${funcNome}`,
            data: new Date()
        }]);
    }
    
    // Atualiza localmente e repopula selects
    await loadEstoqueItens();
    await loadEstoqueMovs();
    populateEstoqueSelects();
    renderEstoque();
    return true;
}

// ============================================================
//  HISTÓRICO — CONSULTA SOB DEMANDA
// ============================================================

/** Inicializa a aba (sem query) */
function renderHistorico() {
    histData = [];
    histFiltrosAtivos = {};
    const area = document.getElementById('hist-result-area');
    if (area) area.innerHTML = `
        <div class="table-container">
            <div class="hist-empty-state">
                <div class="hist-empty-icon"><i data-lucide="file-bar-chart"></i></div>
                <div class="hist-empty-title">Configure os filtros e gere o relatório</div>
                <div class="hist-empty-sub">Selecione o tipo de registro, defina o período e clique em <strong>Gerar Relatório</strong> para consultar os dados.</div>
            </div>
        </div>`;
    if (window.lucide) lucide.createIcons();
}

/** Atualiza filtros dinâmicos conforme o tipo selecionado */
function histAtualizarFiltrosDinamicos(tipo) {
    const container = document.getElementById('hist-dynamic-filters');
    if (!container) return;

    const configs = {
        funcionarios: [
            { id: 'hist-f-status', label: 'Status', type: 'select', opts: [['','Todos os Status'],['ATIVO','Ativo'],['FERIAS','Em Férias'],['AFASTADO','Afastado'],['DESLIGADO','Desligado']] },
            { id: 'hist-f-tipo',   label: 'Cargo',  type: 'select', opts: [['','Todos os Cargos'], ...dpCargos.map(c=>[c.nome, c.nome])] },
        ],
        asos: [
            { id: 'hist-f-tipo',      label: 'Tipo ASO',  type: 'select', opts: [['','Todos'],['ADMISSIONAL','Admissional'],['PERIODICO','Periódico'],['MUDANCA_FUNCAO','Mudança de Função'],['RETORNO_TRABALHO','Retorno ao Trabalho'],['DEMISSIONAL','Demissional']] },
            { id: 'hist-f-resultado', label: 'Resultado', type: 'select', opts: [['','Todos'],['APTO','Apto'],['INAPTO','Inapto'],['APTO_COM_RESTRICOES','Apto c/ Restrições']] },
        ],
        ferias: [
            { id: 'hist-f-status', label: 'Status', type: 'select', opts: [['','Todos'],['AQUISITIVO','Aquisitivo'],['PROGRAMADA','Programada'],['EM_GOZO','Em Gozo'],['CONCLUIDA','Concluída'],['VENCIDA','Vencida']] },
        ],
        ponto: [
            { id: 'hist-f-tipo',        label: 'Tipo',        type: 'select', opts: [['','Todos'],['FALTA','Falta'],['ATRASO','Atraso'],['HORA_EXTRA','Hora Extra'],['SAIDA_ANTECIPADA','Saída Antecipada']] },
            { id: 'hist-f-justificado', label: 'Justificado', type: 'select', opts: [['','Todos'],['true','Sim'],['false','Não']] },
        ],
        atestados: [
            { id: 'hist-f-tipo',   label: 'Tipo',   type: 'select', opts: [['','Todos'],['ATESTADO_MEDICO','Atestado Médico'],['AFASTAMENTO_INSS','Afastamento INSS'],['ACIDENTE_TRABALHO','Acidente de Trabalho'],['LICENCA_MATERNIDADE','Lic. Maternidade'],['LICENCA_PATERNIDADE','Lic. Paternidade'],['OUTROS','Outros']] },
            { id: 'hist-f-status', label: 'Status', type: 'select', opts: [['','Todos'],['ATIVO','Ativo'],['ENCERRADO','Encerrado'],['INDEFERIDO','Indeferido']] },
        ],
        epis: [
            { id: 'hist-f-nome',    label: 'Nome do EPI',     type: 'text',   placeholder: 'Filtrar por nome...' },
            { id: 'hist-f-assinado',label: 'Recibo Assinado', type: 'select', opts: [['','Todos'],['true','Sim'],['false','Não']] },
        ],
        uniformes: [
            { id: 'hist-f-item',   label: 'Item',   type: 'text',   placeholder: 'Ex: Camisa, Bota...' },
            { id: 'hist-f-estado', label: 'Estado', type: 'select', opts: [['','Todos'],['NOVO','Novo'],['BOM','Bom'],['DESGASTADO','Desgastado'],['DANIFICADO','Danificado']] },
        ],
        beneficios: [
            { id: 'hist-f-tipo',  label: 'Tipo',  type: 'select', opts: [['','Todos'],['VT','VT'],['VA','VA'],['VR','VR'],['PLANO_SAUDE','Plano de Saúde'],['PLANO_ODONTO','Plano Odonto'],['SEGURO_VIDA','Seguro de Vida'],['OUTROS','Outros']] },
            { id: 'hist-f-ativo', label: 'Ativo', type: 'select', opts: [['','Todos'],['true','Sim'],['false','Não']] },
        ],
        contratos: [
            { id: 'hist-f-resultado', label: 'Resultado Final', type: 'select', opts: [['','Todos'],['EFETIVADO','Efetivado'],['DESLIGADO','Desligado']] },
        ],
    };

    const fields = configs[tipo] || [];
    if (!fields.length) { container.innerHTML = ''; container.classList.add('hidden'); return; }

    container.classList.remove('hidden');
    container.innerHTML = fields.map(f => {
        if (f.type === 'text') return `<div class="hist-dynamic-group"><label class="hist-filter-label">${f.label}</label><input type="text" id="${f.id}" class="hist-filter-input" placeholder="${f.placeholder || ''}"></div>`;
        const opts = (f.opts || []).map(([v,t]) => `<option value="${v}">${t}</option>`).join('');
        return `<div class="hist-dynamic-group"><label class="hist-filter-label">${f.label}</label><select id="${f.id}" class="hist-filter-select">${opts}</select></div>`;
    }).join('');
    if (window.lucide) lucide.createIcons();
}

/** Limpa todos os filtros */
function histLimparFiltros() {
    ['hist-tipo','hist-data-ini','hist-data-fim','hist-func-id'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    const dyn = document.getElementById('hist-dynamic-filters');
    if (dyn) { dyn.innerHTML = ''; dyn.classList.add('hidden'); }
    renderHistorico();
}

/** Monta chips com os filtros ativos */
function histBuildChips(filtros) {
    const tipoLabels = { funcionarios:'Funcionários', asos:'ASO / Saúde', ferias:'Férias', ponto:'Ponto', atestados:'Atestados', epis:'EPIs', uniformes:'Uniformes', beneficios:'Benefícios', contratos:'Contratos' };
    const labelMap   = { tipo:'Tipo', dataIni:'De', dataFim:'Até', funcId:'Funcionário', status:'Status', tipoEsp:'Tipo Esp.', resultado:'Resultado' };
    const chips = Object.entries(filtros).filter(([,v]) => v).map(([k,v]) => {
        const display = k === 'tipo' ? (tipoLabels[v] || v) : (k === 'funcId' ? (dpFuncionarios.find(f=>f.id===v)?.nome_completo || v) : v);
        return `<span class="hist-chip"><i data-lucide="tag"></i> ${labelMap[k] || k}: <strong>${display}</strong></span>`;
    }).join('');
    return chips ? `<div class="hist-chips">${chips}</div>` : '';
}

/** Executa a query on-demand no Supabase */
async function histGerarRelatorio() {
    const tipo = document.getElementById('hist-tipo')?.value;
    if (!tipo) { toast('Selecione o Tipo de Registro para continuar.', 'error'); return; }

    const dataIni    = document.getElementById('hist-data-ini')?.value      || '';
    const dataFim    = document.getElementById('hist-data-fim')?.value      || '';
    const funcId     = document.getElementById('hist-func-id')?.value       || '';
    const status     = document.getElementById('hist-f-status')?.value      || '';
    const tipoEsp    = document.getElementById('hist-f-tipo')?.value         || '';
    const resultado  = document.getElementById('hist-f-resultado')?.value    || '';
    const justific   = document.getElementById('hist-f-justificado')?.value  || '';
    const assinado   = document.getElementById('hist-f-assinado')?.value     || '';
    const ativo      = document.getElementById('hist-f-ativo')?.value        || '';
    const nomeEpi    = document.getElementById('hist-f-nome')?.value         || '';
    const itemUnif   = document.getElementById('hist-f-item')?.value         || '';
    const estadoUnif = document.getElementById('hist-f-estado')?.value       || '';

    histFiltrosAtivos = { tipo, dataIni, dataFim, funcId, status, tipoEsp, resultado };

    const btn = document.getElementById('btn-hist-gerar');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="hist-spinner"></span> Consultando...'; }
    const area = document.getElementById('hist-result-area');
    if (area) area.innerHTML = '<div class="table-container"><div class="hist-loading"><span class="hist-spinner"></span> Buscando dados...</div></div>';

    try {
        const tableMap = {
            funcionarios: { table: 'dp_funcionarios',       dateField: 'data_admissao'     },
            asos:         { table: 'view_dp_asos',          dateField: 'data_exame'        },
            ferias:       { table: 'view_dp_ferias',        dateField: 'periodo_aq_inicio' },
            ponto:        { table: 'view_dp_ponto',         dateField: 'data'              },
            atestados:    { table: 'view_dp_atestados',     dateField: 'data_inicio'       },
            epis:         { table: 'view_dp_epis',          dateField: 'data_entrega'      },
            uniformes:    { table: 'view_dp_uniformes',     dateField: 'data_entrega'      },
            beneficios:   { table: 'view_dp_beneficios',    dateField: 'data_inicio'       },
            contratos:    { table: 'view_dp_contratos_exp', dateField: 'data_inicio'       },
        };
        const cfg = tableMap[tipo];
        let query = sb.from(cfg.table).select('*');

        if (dataIni) query = query.gte(cfg.dateField, dataIni);
        if (dataFim) query = query.lte(cfg.dateField, dataFim);
        if (funcId && tipo !== 'funcionarios') query = query.eq('funcionario_id', funcId);
        if (funcId && tipo === 'funcionarios') query = query.eq('id', funcId);

        if (tipo === 'funcionarios') {
            if (status)  query = query.eq('status', status);
            if (tipoEsp) query = query.ilike('cargo_nome', `%${tipoEsp}%`);
        } else if (tipo === 'asos') {
            if (tipoEsp)   query = query.eq('tipo', tipoEsp);
            if (resultado) query = query.eq('resultado', resultado);
        } else if (tipo === 'ferias') {
            if (status) query = query.eq('status', status);
        } else if (tipo === 'ponto') {
            if (tipoEsp)        query = query.eq('tipo', tipoEsp);
            if (justific !== '') query = query.eq('justificado', justific === 'true');
        } else if (tipo === 'atestados') {
            if (tipoEsp) query = query.eq('tipo', tipoEsp);
            if (status)  query = query.eq('status', status);
        } else if (tipo === 'epis') {
            if (nomeEpi)        query = query.ilike('nome_epi', `%${nomeEpi}%`);
            if (assinado !== '') query = query.eq('assinatura_recebido', assinado === 'true');
        } else if (tipo === 'uniformes') {
            if (itemUnif)   query = query.ilike('item', `%${itemUnif}%`);
            if (estadoUnif) query = query.eq('estado', estadoUnif);
        } else if (tipo === 'beneficios') {
            if (tipoEsp)   query = query.eq('tipo', tipoEsp);
            if (ativo !== '') query = query.eq('ativo', ativo === 'true');
        } else if (tipo === 'contratos') {
            if (resultado) query = query.eq('resultado_final', resultado);
        }

        const { data, error } = await query.order(cfg.dateField, { ascending: false }).limit(1000);
        if (error) throw error;
        histData = data || [];
        histRenderTabela(tipo);

    } catch (err) {
        console.error('[Histórico]', err);
        toast('Erro ao consultar dados. Tente novamente.', 'error');
        renderHistorico();
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i data-lucide="search"></i> Gerar Relatório'; if (window.lucide) lucide.createIcons(); }
    }
}

/** Renderiza a tabela de resultados dinamicamente por tipo */
function histRenderTabela(tipo) {
    const area = document.getElementById('hist-result-area');
    if (!area) return;

    if (!histData.length) {
        area.innerHTML = `<div class="table-container"><div class="hist-empty-state"><div class="hist-empty-icon"><i data-lucide="search-x"></i></div><div class="hist-empty-title">Nenhum registro encontrado</div><div class="hist-empty-sub">Tente ajustar os filtros e gerar novamente.</div></div></div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }

    const colDefs = {
        funcionarios: [
            {key:'matricula',label:'Matrícula'},{key:'nome_completo',label:'Nome'},{key:'cargo_nome',label:'Cargo'},
            {key:'setor',label:'Setor'},{key:'data_admissao',label:'Admissão',fmt:'date'},{key:'data_demissao',label:'Demissão',fmt:'date'},
            {key:'status',label:'Status',fmt:'badge'},{key:'tipo_contrato',label:'Contrato'},
        ],
        asos: [
            {key:'funcionario_nome',label:'Funcionário'},{key:'tipo',label:'Tipo ASO',fmt:'badge'},
            {key:'data_exame',label:'Data Exame',fmt:'date'},{key:'data_vencimento',label:'Vencimento',fmt:'date'},
            {key:'medico_nome',label:'Médico'},{key:'clinica',label:'Clínica'},{key:'resultado',label:'Resultado',fmt:'badge'},
        ],
        ferias: [
            {key:'funcionario_nome',label:'Funcionário'},{key:'periodo_aq_inicio',label:'Início Aquis.',fmt:'date'},
            {key:'periodo_aq_fim',label:'Fim Aquis.',fmt:'date'},{key:'data_inicio_gozo',label:'Início Gozo',fmt:'date'},
            {key:'data_fim_gozo',label:'Fim Gozo',fmt:'date'},{key:'dias_gozados',label:'Dias'},{key:'status',label:'Status',fmt:'badge'},
        ],
        ponto: [
            {key:'funcionario_nome',label:'Funcionário'},{key:'data',label:'Data',fmt:'date'},{key:'tipo',label:'Tipo',fmt:'badge'},
            {key:'minutos',label:'Minutos'},{key:'justificativa',label:'Justificativa'},{key:'justificado',label:'Justificado',fmt:'bool'},
        ],
        atestados: [
            {key:'funcionario_nome',label:'Funcionário'},{key:'tipo',label:'Tipo',fmt:'badge'},
            {key:'data_inicio',label:'Início',fmt:'date'},{key:'data_fim',label:'Fim',fmt:'date'},
            {key:'dias',label:'Dias'},{key:'cid',label:'CID'},{key:'status',label:'Status',fmt:'badge'},
        ],
        epis: [
            {key:'funcionario_nome',label:'Funcionário'},{key:'nome_epi',label:'EPI'},{key:'ca_numero',label:'Nº CA'},
            {key:'data_entrega',label:'Entrega',fmt:'date'},{key:'data_vencimento_epi',label:'Vencimento',fmt:'date'},
            {key:'quantidade',label:'Qtd'},{key:'assinatura_recebido',label:'Assinado',fmt:'bool'},
        ],
        uniformes: [
            {key:'funcionario_nome',label:'Funcionário'},{key:'item',label:'Item'},{key:'tamanho',label:'Tamanho'},
            {key:'quantidade',label:'Qtd'},{key:'data_entrega',label:'Entrega',fmt:'date'},{key:'estado',label:'Estado',fmt:'badge'},
        ],
        beneficios: [
            {key:'funcionario_nome',label:'Funcionário'},{key:'tipo',label:'Tipo',fmt:'badge'},{key:'descricao',label:'Descrição'},
            {key:'valor',label:'Valor',fmt:'moeda'},{key:'data_inicio',label:'Início',fmt:'date'},{key:'data_fim',label:'Fim',fmt:'date'},
            {key:'ativo',label:'Ativo',fmt:'bool'},
        ],
        contratos: [
            {key:'funcionario_nome',label:'Funcionário'},{key:'data_inicio',label:'Início',fmt:'date'},
            {key:'data_fim_45',label:'Fim 45d',fmt:'date'},{key:'status_45',label:'Status 45d',fmt:'badge'},
            {key:'data_fim_90',label:'Fim 90d',fmt:'date'},{key:'status_90',label:'Status 90d',fmt:'badge'},
            {key:'resultado_final',label:'Resultado',fmt:'badge'},
        ],
    };

    const cols  = colDefs[tipo] || [];
    const chips = histBuildChips(histFiltrosAtivos);
    const sortIco = `<i data-lucide="chevrons-up-down" style="width:11px;opacity:0.3;vertical-align:middle;margin-left:3px;"></i>`;
    const thead = `<thead><tr>${cols.map(c=>`<th onclick="histSortData('${c.key}')" style="cursor:pointer;user-select:none;">${c.label}${sortIco}</th>`).join('')}</tr></thead>`;
    const tbody = `<tbody>${histData.map(row=>`<tr>${cols.map(c=>`<td>${histFormatCell(row[c.key],c.fmt)}</td>`).join('')}</tr>`).join('')}</tbody>`;

    area.innerHTML = `
        ${chips}
        <div class="hist-result-header">
            <div class="hist-result-count"><strong>${histData.length}</strong> registro(s) encontrado(s)</div>
            <div class="hist-export-btns">
                <button class="btn btn-secondary btn-sm" onclick="histExportarExcel()"><i data-lucide="file-spreadsheet"></i> Excel</button>
                <button class="btn btn-secondary btn-sm" onclick="histExportarPdf()"><i data-lucide="file-text"></i> PDF</button>
            </div>
        </div>
        <div class="table-container"><div class="scroll-wrap"><table>${thead}${tbody}</table></div></div>`;
    if (window.lucide) lucide.createIcons();
}

/** Formata células */
function histFormatCell(val, fmt) {
    if (val === null || val === undefined || val === '') return '<span style="color:var(--text-muted)">—</span>';
    if (fmt === 'date')  { try { return new Date(val+'T00:00:00').toLocaleDateString('pt-BR'); } catch { return val; } }
    if (fmt === 'moeda') { return Number(val).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}); }
    if (fmt === 'bool')  { return (val===true||val==='true') ? '<span class="badge badge-ativo">Sim</span>' : '<span class="badge badge-desligado">Não</span>'; }
    if (fmt === 'badge') {
        const cls = {
            ATIVO:'badge-ativo',FERIAS:'badge-ferias',AFASTADO:'badge-afastado',DESLIGADO:'badge-desligado',
            APTO:'badge-apto',INAPTO:'badge-inapto',APTO_COM_RESTRICOES:'badge-pendente',
            PENDENTE:'badge-pendente',APROVADO:'badge-ativo',REPROVADO:'badge-desligado',
            EFETIVADO:'badge-ativo',CONCLUIDA:'badge-ok',VENCIDA:'badge-vencido',
            PROGRAMADA:'badge-info',EM_GOZO:'badge-ferias',AQUISITIVO:'badge-purple',
            FALTA:'badge-desligado',ATRASO:'badge-afastado',HORA_EXTRA:'badge-ativo',SAIDA_ANTECIPADA:'badge-pendente',
            ENCERRADO:'badge-desligado',INDEFERIDO:'badge-desligado',
            NOVO:'badge-ativo',BOM:'badge-ok',DESGASTADO:'badge-pendente',DANIFICADO:'badge-desligado',
            ADMISSIONAL:'badge-info',PERIODICO:'badge-purple',MUDANCA_FUNCAO:'badge-afastado',
            RETORNO_TRABALHO:'badge-ok',DEMISSIONAL:'badge-desligado',
        }[val] || 'badge-info';
        return `<span class="badge ${cls}">${String(val).replace(/_/g,' ')}</span>`;
    }
    return String(val);
}

/** Ordena os dados pelo campo clicado */
let _histSortKey = null, _histSortDir = 'asc';
function histSortData(key) {
    _histSortDir = _histSortKey === key ? (_histSortDir === 'asc' ? 'desc' : 'asc') : 'asc';
    _histSortKey = key;
    histData.sort((a,b) => {
        let vA = a[key], vB = b[key];
        if (typeof vA === 'boolean') { vA = vA?1:0; vB = vB?1:0; }
        else { vA=(vA||'').toString().toLowerCase(); vB=(vB||'').toString().toLowerCase(); }
        return vA<vB ? (_histSortDir==='asc'?-1:1) : vA>vB ? (_histSortDir==='asc'?1:-1) : 0;
    });
    histRenderTabela(histFiltrosAtivos.tipo);
}

/** Exporta para Excel */
function histExportarExcel() {
    if (!histData.length) { toast('Nenhum dado para exportar.','error'); return; }
    if (typeof XLSX === 'undefined') { toast('Biblioteca Excel não carregada.','error'); return; }
    const ws = XLSX.utils.json_to_sheet(histData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Histórico');
    XLSX.writeFile(wb, `historico_dp_${histFiltrosAtivos.tipo}_${new Date().toISOString().slice(0,10)}.xlsx`);
}

/** Exporta para PDF */
function histExportarPdf() {
    if (!histData.length) { toast('Nenhum dado para exportar.','error'); return; }
    if (typeof window.jspdf === 'undefined') { toast('Biblioteca PDF não carregada.','error'); return; }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation:'landscape' });
    const cols = Object.keys(histData[0]);
    const rows = histData.map(r => cols.map(k => r[k] ?? ''));
    doc.setFontSize(13);
    doc.text(`Relatório DP — ${histFiltrosAtivos.tipo}`, 14, 15);
    doc.autoTable({ head:[cols], body:rows, startY:22, styles:{fontSize:7}, theme:'striped' });
    doc.save(`historico_dp_${histFiltrosAtivos.tipo}_${new Date().toISOString().slice(0,10)}.pdf`);
}


