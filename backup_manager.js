// ==============================================================================
//  backup_manager.js
//  Sistema de Backup Manual (Exportação Somente Leitura) e Restauração Segura
//  (Mesclagem via UPSERT em 2 passes respeitando FKs) no Controle de Acesso.
// ==============================================================================
(function (globalScope) {
    'use strict';

    const BACKUP_VERSION = 1;
    const PAGE_SIZE = 1000;
    const UPSERT_BATCH_SIZE = 200;
    const LAST_BACKUP_STORAGE_KEY = 'frotalink_last_backup_meta';

    const TABLE_META = {
        // Sistema & Base
        empresas: { pk: 'id' },
        user_access: { pk: 'id' },
        condutor_config: { pk: 'id' },
        user_column_preferences: { pk: 'id' },
        user_widget_notes: { pk: 'id' },
        reservas_salas: { pk: 'id' },
        whatsapp_config: { pk: 'id' },
        whatsapp_destinatarios: { pk: 'id' },
        fornecedores: { pk: 'id', deferredFk: ['plano_contas_id'] },
        centros_custo: { pk: 'id', selfRef: 'parent_id' },
        formas_pagamento: { pk: 'id' },
        especies_nota: { pk: 'id' },

        // Frota
        veiculo_marcas: { pk: 'id' },
        veiculo_motivos_inativacao: { pk: 'id' },
        veiculo_seguradoras: { pk: 'id' },
        veiculo_seguro_formas_pagamento: { pk: 'id' },
        motoristas: { pk: 'id' },
        veiculos: { pk: 'id' },
        veiculo_situacoes_log: { pk: 'id' },
        veiculo_pendencias: { pk: 'id' },
        condutor_lancamentos_pendentes: { pk: 'id' },

        // Abastecimento
        categorias_posto: { pk: 'id' },
        tipos_combustivel: { pk: 'id' },
        postos: { pk: 'id' },
        importacoes_abastecimento: { pk: 'id' },
        abastecimentos: { pk: 'id' },
        alertas_fuel_ignorados: { pk: 'alert_key' },

        // Comercial
        com_status: { pk: 'id' },
        com_tipos_atendimento: { pk: 'id' },
        com_tipos_demanda: { pk: 'id' },
        com_tipos_veiculo: { pk: 'id' },
        com_tabelas_preco: { pk: 'id' },
        com_contratos: { pk: 'id' },
        com_prestadores: { pk: 'id' },
        com_prestador_veiculos: { pk: 'id' },
        com_prestador_veiculo_vinculos: { pk: 'id' },
        com_proposta_historico: { pk: 'id' },
        com_proposta_itens: { pk: 'id' },

        // Financeiro
        fin_plano_contas: { pk: 'id', selfRef: 'parent_id' },
        fin_centros_custo: { pk: 'id', selfRef: 'parent_id' },
        fin_contas_bancarias: { pk: 'id' },
        fin_lancamentos: { pk: 'id', selfRef: 'pai_id', deferredFk: ['compra_id', 'manutencao_id'] },
        fin_lancamento_itens: { pk: 'id' },
        fin_lancamento_adicionais: { pk: 'id' },
        fin_lancamento_descontos: { pk: 'id' },
        fin_lancamento_parcelas: { pk: 'id' },
        fin_rateios: { pk: 'id' },
        fin_conciliacao: { pk: 'id' },
        fin_transferencias_bancarias: { pk: 'id' },

        // Estoque
        estoque_categorias: { pk: 'id' },
        estoque_fornecedores: { pk: 'id' },
        estoque_marcas: { pk: 'id' },
        estoque_modelos: { pk: 'id' },
        estoque_unidades: { pk: 'id' },
        estoque_clientes: { pk: 'id' },
        estoque: { pk: 'id' },
        estoque_movimentacoes: { pk: 'id' },
        vendas: { pk: 'id' },
        venda_itens: { pk: 'id' },

        // Compras
        compras: { pk: 'id', selfRef: 'parent_faturamento_id', deferredFk: ['manutencao_os_id'] },
        compra_itens: { pk: 'id' },
        compra_adicionais: { pk: 'id' },
        compra_parcelas: { pk: 'id' },

        // Manutenção
        manutencao_acoes: { pk: 'id' },
        manutencao_tipos: { pk: 'id' },
        manutencao_servicos: { pk: 'id' },
        manutencao_planos: { pk: 'id' },
        manutencao_plano_itens: { pk: 'id' },
        manutencoes: { pk: 'id' },
        manutencao_itens: { pk: 'id' },
        manutencao_ordens_servico: { pk: 'id', deferredFk: ['compra_id'] },
        manutencao_os_itens: { pk: 'id' },
        pneus: { pk: 'id' },
        pneus_movimentacoes: { pk: 'id' },

        // Fechamento
        fechamento_custos_adicionais: { pk: 'id' },
        fechamento_parcelamentos: { pk: 'id' },

        // Departamento Pessoal
        dp_cargos: { pk: 'id' },
        dp_setores: { pk: 'id' },
        dp_beneficios_catalogo: { pk: 'id' },
        dp_funcionarios: { pk: 'id' },
        dp_asos: { pk: 'id' },
        dp_atestados: { pk: 'id' },
        dp_beneficios: { pk: 'id' },
        dp_checklist_exp: { pk: 'id' },
        dp_contratos_exp: { pk: 'id' },
        dp_epis: { pk: 'id' },
        dp_estoque_itens: { pk: 'id' },
        dp_estoque_movimentacoes: { pk: 'id' },
        dp_ferias: { pk: 'id' },
        dp_uniformes: { pk: 'id' },

        // Auditoria
        logs_atividade: { pk: 'id' }
    };

    const BACKUP_MODULES = [
        {
            key: 'sistema',
            label: 'Sistema, Usuários & Base',
            description: 'Empresas, acessos, preferências, fornecedores, formas/espécies e WhatsApp',
            tables: [
                'empresas', 'user_access', 'condutor_config', 'user_column_preferences', 'user_widget_notes',
                'reservas_salas', 'whatsapp_config', 'whatsapp_destinatarios',
                'fornecedores', 'centros_custo', 'formas_pagamento', 'especies_nota'
            ]
        },
        {
            key: 'frota',
            label: 'Frota & Motoristas',
            description: 'Veículos, motoristas, seguradoras, marcas e histórico de alocações',
            tables: [
                'veiculo_marcas', 'veiculo_motivos_inativacao', 'veiculo_seguradoras',
                'veiculo_seguro_formas_pagamento', 'motoristas', 'veiculos', 'veiculo_situacoes_log',
                'veiculo_pendencias', 'condutor_lancamentos_pendentes'
            ]
        },
        {
            key: 'abastecimento',
            label: 'Abastecimento',
            description: 'Postos, combustíveis, importações, abastecimentos e alertas ignorados',
            tables: [
                'categorias_posto', 'tipos_combustivel', 'postos',
                'importacoes_abastecimento', 'abastecimentos', 'alertas_fuel_ignorados'
            ]
        },
        {
            key: 'comercial',
            label: 'Comercial',
            description: 'Contratos, prestadores/agregados, tabelas de preço e propostas',
            tables: [
                'com_status', 'com_tipos_atendimento', 'com_tipos_demanda', 'com_tipos_veiculo',
                'com_tabelas_preco', 'com_contratos', 'com_prestadores',
                'com_prestador_veiculos', 'com_prestador_veiculo_vinculos',
                'com_proposta_historico', 'com_proposta_itens'
            ]
        },
        {
            key: 'estoque',
            label: 'Estoque & Saídas',
            description: 'Produtos, categorias/marcas, movimentações e vendas/saídas',
            tables: [
                'estoque_categorias', 'estoque_fornecedores', 'estoque_marcas', 'estoque_modelos',
                'estoque_unidades', 'estoque_clientes', 'estoque', 'estoque_movimentacoes',
                'vendas', 'venda_itens'
            ]
        },
        {
            key: 'manutencao',
            label: 'Manutenção, Planos & O.S.',
            description: 'Manutenções, itens, planos preventivos e Ordens de Serviço',
            tables: [
                'manutencao_acoes', 'manutencao_tipos', 'manutencao_servicos',
                'manutencao_planos', 'manutencao_plano_itens', 'manutencoes',
                'manutencao_itens', 'manutencao_ordens_servico', 'manutencao_os_itens',
                'pneus', 'pneus_movimentacoes'
            ]
        },
        {
            key: 'compras',
            label: 'Compras & Vales',
            description: 'Notas fiscais/vales, itens de compra, adicionais e parcelas',
            tables: ['compras', 'compra_itens', 'compra_adicionais', 'compra_parcelas']
        },
        {
            key: 'financeiro',
            label: 'Financeiro',
            description: 'Plano de contas, bancos, lançamentos, parcelas, rateios e transferências',
            tables: [
                'fin_plano_contas', 'fin_centros_custo', 'fin_contas_bancarias',
                'fin_lancamentos', 'fin_lancamento_itens', 'fin_lancamento_adicionais',
                'fin_lancamento_descontos', 'fin_lancamento_parcelas', 'fin_rateios',
                'fin_conciliacao', 'fin_transferencias_bancarias'
            ]
        },
        {
            key: 'fechamento',
            label: 'Fechamento',
            description: 'Custos adicionais e parcelamentos de fechamento',
            tables: ['fechamento_custos_adicionais', 'fechamento_parcelamentos']
        },
        {
            key: 'dp',
            label: 'Departamento Pessoal',
            description: 'Funcionários, cargos, setores, ASOs, atestados, férias, EPIs e uniformes',
            tables: [
                'dp_cargos', 'dp_setores', 'dp_beneficios_catalogo', 'dp_funcionarios',
                'dp_asos', 'dp_atestados', 'dp_beneficios', 'dp_checklist_exp',
                'dp_contratos_exp', 'dp_epis', 'dp_estoque_itens', 'dp_estoque_movimentacoes',
                'dp_ferias', 'dp_uniformes'
            ]
        },
        {
            key: 'auditoria',
            label: 'Auditoria (Logs)',
            description: 'Histórico de logs de atividade do sistema',
            tables: ['logs_atividade'],
            defaultRestoreSelected: false
        }
    ];

    const GLOBAL_RESTORE_ORDER = [
        // 1. Sistema & Cadastros Base
        'empresas',
        'user_access',
        'condutor_config',
        'user_column_preferences',
        'user_widget_notes',
        'reservas_salas',
        'whatsapp_config',
        'whatsapp_destinatarios',
        'fin_plano_contas',
        'fin_centros_custo',
        'fin_contas_bancarias',
        'centros_custo',
        'formas_pagamento',
        'especies_nota',
        'fornecedores',

        // 2. Frota
        'veiculo_marcas',
        'veiculo_motivos_inativacao',
        'veiculo_seguradoras',
        'veiculo_seguro_formas_pagamento',
        'motoristas',
        'veiculos',
        'veiculo_situacoes_log',
        'veiculo_pendencias',

        // 3. Abastecimento
        'categorias_posto',
        'tipos_combustivel',
        'postos',
        'importacoes_abastecimento',
        'abastecimentos',
        'alertas_fuel_ignorados',

        // 4. Comercial
        'com_status',
        'com_tipos_atendimento',
        'com_tipos_demanda',
        'com_tipos_veiculo',
        'com_tabelas_preco',
        'com_contratos',
        'com_prestadores',
        'com_prestador_veiculos',
        'com_prestador_veiculo_vinculos',
        'condutor_lancamentos_pendentes',
        'com_proposta_historico',
        'com_proposta_itens',

        // 5. Estoque Base
        'estoque_categorias',
        'estoque_fornecedores',
        'estoque_marcas',
        'estoque_modelos',
        'estoque_unidades',
        'estoque_clientes',
        'estoque',

        // 6. Manutenção Base & Planos
        'manutencao_acoes',
        'manutencao_tipos',
        'manutencao_servicos',
        'manutencao_planos',
        'manutencao_plano_itens',

        // 7. Compras <-> Manutenção <-> Estoque
        'compras',
        'manutencoes',
        'manutencao_itens',
        'manutencao_ordens_servico',
        'manutencao_os_itens',
        'pneus',
        'pneus_movimentacoes',
        'compra_itens',
        'compra_adicionais',
        'compra_parcelas',
        'estoque_movimentacoes',
        'vendas',
        'venda_itens',

        // 8. Financeiro Transacional
        'fin_lancamentos',
        'fin_lancamento_itens',
        'fin_lancamento_adicionais',
        'fin_lancamento_descontos',
        'fin_lancamento_parcelas',
        'fin_rateios',
        'fin_conciliacao',
        'fin_transferencias_bancarias',

        // 9. Fechamento
        'fechamento_custos_adicionais',
        'fechamento_parcelamentos',

        // 10. Departamento Pessoal
        'dp_cargos',
        'dp_setores',
        'dp_beneficios_catalogo',
        'dp_funcionarios',
        'dp_asos',
        'dp_atestados',
        'dp_beneficios',
        'dp_checklist_exp',
        'dp_contratos_exp',
        'dp_epis',
        'dp_estoque_itens',
        'dp_estoque_movimentacoes',
        'dp_ferias',
        'dp_uniformes',

        // 11. Auditoria
        'logs_atividade'
    ];

    let loadedBackupPayload = null;
    let isBackupBusy = false;

    function escHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function pad2(n) {
        return String(n).padStart(2, '0');
    }

    function buildBackupFilename(dateObj = new Date(), prefix = 'frotalink-backup') {
        const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
        const yyyy = d.getFullYear();
        const mm = pad2(d.getMonth() + 1);
        const dd = pad2(d.getDate());
        const hh = pad2(d.getHours());
        const mi = pad2(d.getMinutes());
        return `${prefix}-${yyyy}-${mm}-${dd}_${hh}-${mi}.json`;
    }

    async function computeSha256Hex(text) {
        try {
            const subtle = globalScope.crypto && globalScope.crypto.subtle;
            if (!subtle || typeof TextEncoder === 'undefined') return null;
            const bytes = new TextEncoder().encode(String(text));
            const hashBuf = await subtle.digest('SHA-256', bytes);
            return Array.from(new Uint8Array(hashBuf))
                .map(b => b.toString(16).padStart(2, '0'))
                .join('');
        } catch (_) {
            return null;
        }
    }

    function topologicalSortSelfRef(rows, pkCol, selfRefCol) {
        if (!Array.isArray(rows) || rows.length <= 1 || !selfRefCol) {
            return Array.isArray(rows) ? [...rows] : [];
        }
        const byPk = new Map();
        rows.forEach(r => {
            if (r && r[pkCol] != null) byPk.set(String(r[pkCol]), r);
        });

        const depthMemo = new Map();
        const visiting = new Set();

        function getDepth(row) {
            if (!row || row[pkCol] == null) return 0;
            const pk = String(row[pkCol]);
            if (depthMemo.has(pk)) return depthMemo.get(pk);
            if (visiting.has(pk)) return 0; // Ciclo

            const parentId = row[selfRefCol];
            if (parentId == null || String(parentId) === pk || !byPk.has(String(parentId))) {
                depthMemo.set(pk, 0);
                return 0;
            }
            visiting.add(pk);
            const depth = 1 + getDepth(byPk.get(String(parentId)));
            visiting.delete(pk);
            depthMemo.set(pk, depth);
            return depth;
        }

        return rows
            .map((r, idx) => ({ r, idx, depth: getDepth(r) }))
            .sort((a, b) => (a.depth - b.depth) || (a.idx - b.idx))
            .map(entry => entry.r);
    }

    function prepareTwoPassRecords(rows, tableMeta) {
        const meta = tableMeta || { pk: 'id' };
        const pkCol = meta.pk || 'id';
        const deferCols = [];
        if (meta.selfRef) deferCols.push(meta.selfRef);
        if (Array.isArray(meta.deferredFk)) {
            meta.deferredFk.forEach(c => {
                if (c && !deferCols.includes(c)) deferCols.push(c);
            });
        }

        const ordered = meta.selfRef ? topologicalSortSelfRef(rows, pkCol, meta.selfRef) : [...(rows || [])];
        if (deferCols.length === 0) {
            return { pass1Rows: ordered, pass2Patches: [] };
        }

        const pass1Rows = [];
        const pass2Patches = [];

        ordered.forEach(row => {
            if (!row || typeof row !== 'object') return;
            const clone = { ...row };
            const patch = {};
            let hasDeferred = false;

            deferCols.forEach(col => {
                if (Object.prototype.hasOwnProperty.call(clone, col) && clone[col] !== null && clone[col] !== undefined) {
                    patch[col] = clone[col];
                    clone[col] = null;
                    hasDeferred = true;
                }
            });

            pass1Rows.push(clone);
            if (hasDeferred && clone[pkCol] !== null && clone[pkCol] !== undefined) {
                pass2Patches.push({ pkVal: clone[pkCol], patch });
            }
        });

        return { pass1Rows, pass2Patches };
    }

    function getAdminSupabaseClient() {
        return globalScope.authClient || globalScope.supabaseClient || null;
    }

    function ensureAdminAccess() {
        if (globalScope.currentUserRole !== 'admin') {
            alert('Acesso negado: apenas administradores podem gerar ou restaurar backups.');
            return false;
        }
        const client = getAdminSupabaseClient();
        if (!client) {
            alert('Conexão com o banco de dados ainda não está pronta. Aguarde um instante.');
            return false;
        }
        return true;
    }

    function setProgressUI(prefix, pct, text) {
        const wrap = document.getElementById(`backup${prefix}ProgressWrap`);
        const bar = document.getElementById(`backup${prefix}Bar`);
        const statusEl = document.getElementById(`backup${prefix}Status`);
        if (wrap) wrap.style.display = 'block';
        if (bar) bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        if (statusEl && text !== undefined) statusEl.textContent = text;
    }

    function renderLastBackupMeta() {
        const el = document.getElementById('backupLastInfo');
        if (!el || typeof localStorage === 'undefined') return;
        try {
            const raw = localStorage.getItem(LAST_BACKUP_STORAGE_KEY);
            if (!raw) {
                el.textContent = 'Nenhum backup manual gerado neste navegador ainda.';
                return;
            }
            const meta = JSON.parse(raw);
            const dt = meta.created_at ? new Date(meta.created_at).toLocaleString('pt-BR') : '-';
            el.innerHTML = `Último backup local: <strong>${escHtml(meta.filename || 'backup.json')}</strong> • ${escHtml(dt)} • <strong>${Number(meta.total_records || 0).toLocaleString('pt-BR')}</strong> registros`;
        } catch (_) {
            el.textContent = 'Nenhum backup manual gerado neste navegador ainda.';
        }
    }

    function renderExportModuleGrid() {
        const grid = document.getElementById('backupModuleSelectGrid');
        if (!grid) return;
        grid.innerHTML = BACKUP_MODULES.map(mod => `
            <label style="display:flex; align-items:flex-start; gap:0.55rem; padding:0.75rem 0.85rem; border-radius:10px; border:1px solid var(--border-card); background:rgba(255,255,255,0.03); cursor:pointer;">
                <input type="checkbox" class="backup-export-mod-chk" value="${mod.key}" checked style="margin-top:2px; accent-color:var(--primary); width:15px; height:15px; flex-shrink:0;">
                <div style="min-width:0;">
                    <div style="font-size:0.84rem; font-weight:700; color:var(--text-main);">${escHtml(mod.label)}</div>
                    <div style="font-size:0.72rem; color:var(--text-muted); line-height:1.35; margin-top:2px;">${escHtml(mod.description)} (${mod.tables.length} tabelas)</div>
                </div>
            </label>
        `).join('');
    }

    function bindDropZoneEvents() {
        const dropZone = document.getElementById('backupDropZone');
        const fileInput = document.getElementById('backupFileInput');
        if (!dropZone || !fileInput || dropZone.dataset.bound === '1') return;
        dropZone.dataset.bound = '1';

        dropZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropZone.style.borderColor = '#10b981';
            dropZone.style.background = 'rgba(16, 185, 129, 0.08)';
        });
        dropZone.addEventListener('dragleave', () => {
            dropZone.style.borderColor = '';
            dropZone.style.background = '';
        });
        dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.style.borderColor = '';
            dropZone.style.background = '';
            const file = e.dataTransfer?.files?.[0];
            if (file) globalScope.handleBackupFileSelected(file);
        });
        fileInput.addEventListener('change', (e) => {
            const file = e.target?.files?.[0];
            if (file) globalScope.handleBackupFileSelected(file);
        });
    }

    globalScope.initBackupTabUI = function () {
        renderExportModuleGrid();
        renderLastBackupMeta();
        bindDropZoneEvents();
        if (globalScope.lucide && typeof globalScope.lucide.createIcons === 'function') {
            globalScope.lucide.createIcons();
        }
    };

    globalScope.toggleAllExportModules = function (checked) {
        document.querySelectorAll('.backup-export-mod-chk').forEach(chk => {
            chk.checked = Boolean(checked);
        });
    };

    async function fetchTableAllRowsReadOnly(client, tableName) {
        const meta = TABLE_META[tableName] || { pk: 'id' };
        const orderCol = meta.pk || 'id';
        const rows = [];
        let offset = 0;

        while (true) {
            const { data, error } = await client
                .from(tableName)
                .select('*')
                .order(orderCol, { ascending: true })
                .range(offset, offset + PAGE_SIZE - 1);

            if (error) {
                const code = String(error.code || '').toUpperCase();
                const msg = String(error.message || '').toLowerCase();
                if (code === 'PGRST205' || code === '42P01' || msg.includes('does not exist')) {
                    return { rows: [], skippedMissing: true };
                }
                throw new Error(`${tableName}: ${error.message || 'Erro de leitura'}`);
            }

            const batch = data || [];
            rows.push(...batch);
            if (batch.length < PAGE_SIZE) break;
            offset += PAGE_SIZE;
        }

        return { rows, skippedMissing: false };
    }

    globalScope.startSystemBackup = async function (options = {}) {
        if (isBackupBusy) return;
        if (!ensureAdminAccess()) return;

        const client = getAdminSupabaseClient();
        let selectedModuleKeys;
        if (options.allModules) {
            selectedModuleKeys = BACKUP_MODULES.map(m => m.key);
        } else {
            selectedModuleKeys = Array.from(document.querySelectorAll('.backup-export-mod-chk:checked')).map(c => c.value);
        }

        if (selectedModuleKeys.length === 0) {
            alert('Selecione ao menos um módulo para gerar o backup.');
            return;
        }

        const tablesToExport = [];
        selectedModuleKeys.forEach(mk => {
            const mod = BACKUP_MODULES.find(m => m.key === mk);
            if (mod) {
                mod.tables.forEach(t => {
                    if (!tablesToExport.includes(t)) tablesToExport.push(t);
                });
            }
        });

        isBackupBusy = true;
        const btnExport = document.getElementById('btnStartBackup');
        const btnPre = document.getElementById('btnPreRestoreBackup');
        if (btnExport) btnExport.disabled = true;
        if (btnPre) btnPre.disabled = true;

        const tablesData = {};
        const counts = {};
        const skippedTables = [];
        let totalRecords = 0;

        try {
            for (let idx = 0; idx < tablesToExport.length; idx++) {
                const tableName = tablesToExport[idx];
                const pct = Math.round(((idx) / tablesToExport.length) * 100);
                setProgressUI('Export', pct, `Lendo tabela (${idx + 1}/${tablesToExport.length}): ${tableName}...`);

                const res = await fetchTableAllRowsReadOnly(client, tableName);
                if (res.skippedMissing) {
                    skippedTables.push(tableName);
                } else {
                    tablesData[tableName] = res.rows;
                    counts[tableName] = res.rows.length;
                    totalRecords += res.rows.length;
                }
            }

            setProgressUI('Export', 98, 'Calculando assinatura de integridade SHA-256...');
            const checksum = await computeSha256Hex(JSON.stringify(tablesData));
            const now = new Date();
            const filename = buildBackupFilename(now, options.prefix || 'frotalink-backup');

            const backupDoc = {
                app: 'FrotaLink',
                backup_version: BACKUP_VERSION,
                created_at: now.toISOString(),
                exported_by: globalScope.currentUser?.email || 'admin',
                modules_included: selectedModuleKeys,
                total_tables: Object.keys(tablesData).length,
                total_records: totalRecords,
                skipped_tables: skippedTables,
                counts,
                checksum_sha256: checksum,
                tables: tablesData
            };

            const jsonStr = JSON.stringify(backupDoc, null, 2);
            const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);

            try {
                localStorage.setItem(LAST_BACKUP_STORAGE_KEY, JSON.stringify({
                    filename,
                    created_at: now.toISOString(),
                    total_records: totalRecords,
                    total_tables: Object.keys(tablesData).length
                }));
                renderLastBackupMeta();
            } catch (_) {}

            if (typeof globalScope.registrarLog === 'function') {
                globalScope.registrarLog('sistema', 'BACKUP', `DETALHE: Exportou backup manual "${filename}" com ${totalRecords} registros em ${Object.keys(tablesData).length} tabelas.`);
            }

            setProgressUI('Export', 100, `Concluído! Arquivo "${filename}" baixado (${totalRecords.toLocaleString('pt-BR')} registros).`);
        } catch (err) {
            console.error('[Backup] Erro ao exportar:', err);
            setProgressUI('Export', 0, `Erro ao gerar backup: ${err.message}`);
            alert('Erro ao gerar backup: ' + err.message);
        } finally {
            isBackupBusy = false;
            if (btnExport) btnExport.disabled = false;
            if (btnPre) btnPre.disabled = false;
        }
    };

    function updateRestoreButtonState() {
        const confirmVal = (document.getElementById('backupRestoreConfirmInput')?.value || '').trim().toUpperCase();
        const checkedMods = document.querySelectorAll('.backup-restore-mod-chk:checked').length;
        const btn = document.getElementById('btnExecuteRestore');
        if (!btn) return;
        const enabled = Boolean(loadedBackupPayload) && !isBackupBusy && confirmVal === 'RESTAURAR' && checkedMods > 0;
        btn.disabled = !enabled;
        btn.style.opacity = enabled ? '1' : '0.5';
        btn.style.cursor = enabled ? 'pointer' : 'not-allowed';
    }
    globalScope.updateBackupRestoreButtonState = updateRestoreButtonState;

    globalScope.handleBackupFileSelected = async function (file) {
        if (!file) return;
        const previewEl = document.getElementById('backupRestorePreview');
        const resultEl = document.getElementById('backupRestoreResult');
        const progressWrap = document.getElementById('backupRestoreProgressWrap');
        if (resultEl) { resultEl.style.display = 'none'; resultEl.innerHTML = ''; }
        if (progressWrap) progressWrap.style.display = 'none';

        try {
            const text = await file.text();
            const parsed = JSON.parse(text);

            if (!parsed || parsed.app !== 'FrotaLink' || !parsed.tables || typeof parsed.tables !== 'object') {
                throw new Error('Este arquivo não é um backup válido do FrotaLink.');
            }

            let integrityHtml = '';
            if (parsed.checksum_sha256) {
                const recomputed = await computeSha256Hex(JSON.stringify(parsed.tables));
                if (recomputed && recomputed === parsed.checksum_sha256) {
                    integrityHtml = `<span style="display:inline-flex; align-items:center; gap:4px; padding:3px 9px; border-radius:999px; font-size:0.72rem; font-weight:700; background:rgba(16,185,129,0.14); color:#10b981; border:1px solid rgba(16,185,129,0.3);">✓ Integridade SHA-256 verificada</span>`;
                } else if (recomputed) {
                    integrityHtml = `<span style="display:inline-flex; align-items:center; gap:4px; padding:3px 9px; border-radius:999px; font-size:0.72rem; font-weight:700; background:rgba(245,158,11,0.15); color:#f59e0b; border:1px solid rgba(245,158,11,0.35);">⚠ Checksum diferente (arquivo foi alterado manualmente)</span>`;
                } else {
                    integrityHtml = `<span style="display:inline-flex; align-items:center; gap:4px; padding:3px 9px; border-radius:999px; font-size:0.72rem; font-weight:700; background:rgba(99,102,241,0.14); color:#818cf8; border:1px solid rgba(99,102,241,0.3);">SHA-256 presente (validação indisponível neste contexto)</span>`;
                }
            } else {
                integrityHtml = `<span style="display:inline-flex; align-items:center; gap:4px; padding:3px 9px; border-radius:999px; font-size:0.72rem; font-weight:700; background:rgba(245,158,11,0.15); color:#f59e0b; border:1px solid rgba(245,158,11,0.35);">Sem assinatura SHA-256</span>`;
            }

            loadedBackupPayload = parsed;

            const dtStr = parsed.created_at ? new Date(parsed.created_at).toLocaleString('pt-BR') : 'Desconhecida';
            const fileSizeKb = (file.size / 1024).toFixed(1);
            const totalRec = Object.values(parsed.tables).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);

            const metaEl = document.getElementById('backupRestoreMeta');
            if (metaEl) {
                metaEl.innerHTML = `
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.65rem;">
                        <div>
                            <div style="font-size:0.9rem; font-weight:800; color:var(--text-main);">${escHtml(file.name)}</div>
                            <div style="font-size:0.76rem; color:var(--text-muted);">Gerado em <strong>${escHtml(dtStr)}</strong> por <strong>${escHtml(parsed.exported_by || '-')}</strong> • ${fileSizeKb} KB • <strong>${totalRec.toLocaleString('pt-BR')}</strong> registros</div>
                        </div>
                        ${integrityHtml}
                    </div>
                `;
            }

            const modGrid = document.getElementById('backupRestoreModuleGrid');
            if (modGrid) {
                const modCards = BACKUP_MODULES.map(mod => {
                    const presentTables = mod.tables.filter(t => Array.isArray(parsed.tables[t]));
                    if (presentTables.length === 0) return '';
                    const modRowsCount = presentTables.reduce((s, t) => s + parsed.tables[t].length, 0);
                    const checkedAttr = mod.defaultRestoreSelected === false ? '' : 'checked';
                    return `
                        <label style="display:flex; align-items:flex-start; gap:0.55rem; padding:0.7rem 0.85rem; border-radius:10px; border:1px solid var(--border-card); background:rgba(255,255,255,0.03); cursor:pointer;">
                            <input type="checkbox" class="backup-restore-mod-chk" value="${mod.key}" ${checkedAttr} onchange="updateBackupRestoreButtonState()" style="margin-top:2px; accent-color:var(--primary); width:15px; height:15px; flex-shrink:0;">
                            <div style="min-width:0;">
                                <div style="font-size:0.83rem; font-weight:700; color:var(--text-main);">${escHtml(mod.label)}</div>
                                <div style="font-size:0.72rem; color:var(--text-muted);">${modRowsCount.toLocaleString('pt-BR')} registro(s) • ${presentTables.length} tabela(s)</div>
                            </div>
                        </label>
                    `;
                }).filter(Boolean);

                modGrid.innerHTML = modCards.length > 0
                    ? modCards.join('')
                    : '<div style="color:var(--danger); font-size:0.85rem;">Nenhuma tabela reconhecida encontrada dentro do arquivo.</div>';
            }

            const confirmInput = document.getElementById('backupRestoreConfirmInput');
            if (confirmInput) confirmInput.value = '';
            if (previewEl) previewEl.style.display = 'block';
            updateRestoreButtonState();
            if (globalScope.lucide && typeof globalScope.lucide.createIcons === 'function') {
                globalScope.lucide.createIcons();
            }
        } catch (err) {
            loadedBackupPayload = null;
            if (previewEl) previewEl.style.display = 'none';
            alert('Não foi possível ler o arquivo de backup: ' + err.message);
        }
    };

    async function upsertBatchWithFallback(client, tableName, pkCol, batch) {
        if (!batch || batch.length === 0) return { okCount: 0, errors: [] };
        const { error } = await client.from(tableName).upsert(batch, { onConflict: pkCol });
        if (!error) {
            return { okCount: batch.length, errors: [] };
        }
        // Fallback linha a linha para não bloquear o restante da tabela
        let okCount = 0;
        const errors = [];
        for (const row of batch) {
            const { error: rowErr } = await client.from(tableName).upsert([row], { onConflict: pkCol });
            if (rowErr) {
                errors.push(`${tableName} (${row[pkCol] || '?'}): ${rowErr.message}`);
            } else {
                okCount++;
            }
        }
        return { okCount, errors };
    }

    globalScope.executeSystemRestore = async function () {
        if (isBackupBusy) return;
        if (!ensureAdminAccess()) return;
        if (!loadedBackupPayload || !loadedBackupPayload.tables) {
            alert('Carregue um arquivo de backup válido antes de restaurar.');
            return;
        }

        const confirmVal = (document.getElementById('backupRestoreConfirmInput')?.value || '').trim().toUpperCase();
        if (confirmVal !== 'RESTAURAR') {
            alert('Digite RESTAURAR no campo de confirmação para liberar a importação.');
            return;
        }

        const selectedModKeys = Array.from(document.querySelectorAll('.backup-restore-mod-chk:checked')).map(c => c.value);
        if (selectedModKeys.length === 0) {
            alert('Selecione pelo menos um módulo para restaurar.');
            return;
        }

        const selectedTablesSet = new Set();
        selectedModKeys.forEach(mk => {
            const mod = BACKUP_MODULES.find(m => m.key === mk);
            if (mod) {
                mod.tables.forEach(t => {
                    if (Array.isArray(loadedBackupPayload.tables[t]) && loadedBackupPayload.tables[t].length > 0) {
                        selectedTablesSet.add(t);
                    }
                });
            }
        });

        const tablesInOrder = GLOBAL_RESTORE_ORDER.filter(t => selectedTablesSet.has(t));
        if (tablesInOrder.length === 0) {
            alert('As tabelas dos módulos selecionados estão vazias neste arquivo de backup.');
            return;
        }

        const client = getAdminSupabaseClient();
        isBackupBusy = true;
        updateRestoreButtonState();
        const resultEl = document.getElementById('backupRestoreResult');
        if (resultEl) { resultEl.style.display = 'none'; resultEl.innerHTML = ''; }

        let totalApplied = 0;
        let totalErrors = [];
        const pass2Queue = [];
        let pass2Applied = 0;

        try {
            // Passe 1: Upsert respeitando ordem pai -> filho com FKs cíclicas/auto-ref diferidas
            for (let idx = 0; idx < tablesInOrder.length; idx++) {
                const tableName = tablesInOrder[idx];
                const meta = TABLE_META[tableName] || { pk: 'id' };
                const pkCol = meta.pk || 'id';
                const rawRows = loadedBackupPayload.tables[tableName] || [];
                const { pass1Rows, pass2Patches } = prepareTwoPassRecords(rawRows, meta);

                const pct = Math.round((idx / tablesInOrder.length) * 80);
                setProgressUI('Restore', pct, `Restaurando (${idx + 1}/${tablesInOrder.length}): ${tableName} (${pass1Rows.length} reg.)...`);

                for (let b = 0; b < pass1Rows.length; b += UPSERT_BATCH_SIZE) {
                    const batch = pass1Rows.slice(b, b + UPSERT_BATCH_SIZE);
                    const res = await upsertBatchWithFallback(client, tableName, pkCol, batch);
                    totalApplied += res.okCount;
                    if (res.errors.length > 0) totalErrors.push(...res.errors);
                }

                if (pass2Patches.length > 0) {
                    pass2Queue.push({ tableName, pkCol, patches: pass2Patches });
                }
            }

            // Passe 2: Reaplicar auto-referências e referências cruzadas (ex: compras <-> OS, plano de contas, parcelas pai)
            for (let pIdx = 0; pIdx < pass2Queue.length; pIdx++) {
                const { tableName, pkCol, patches } = pass2Queue[pIdx];
                const pct = 80 + Math.round(((pIdx + 1) / Math.max(1, pass2Queue.length)) * 18);
                setProgressUI('Restore', pct, `Vinculando referências (${pIdx + 1}/${pass2Queue.length}): ${tableName}...`);

                for (const item of patches) {
                    const { error: updErr } = await client
                        .from(tableName)
                        .update(item.patch)
                        .eq(pkCol, item.pkVal);
                    if (updErr) {
                        totalErrors.push(`${tableName} (vínculo ${item.pkVal}): ${updErr.message}`);
                    } else {
                        pass2Applied++;
                    }
                }
            }

            setProgressUI('Restore', 100, `Restauração finalizada: ${totalApplied.toLocaleString('pt-BR')} registro(s) aplicados em ${tablesInOrder.length} tabela(s).`);

            if (typeof globalScope.registrarLog === 'function') {
                globalScope.registrarLog('sistema', 'RESTAURAÇÃO', `DETALHE: Restaurou ${totalApplied} registros em ${tablesInOrder.length} tabela(s) via backup manual (módulos: ${selectedModKeys.join(', ')}).`);
            }

            if (resultEl) {
                const hasWarn = totalErrors.length > 0;
                resultEl.style.display = 'block';
                resultEl.innerHTML = `
                    <div style="padding:0.9rem 1rem; border-radius:10px; border:1px solid ${hasWarn ? 'rgba(245,158,11,0.35)' : 'rgba(16,185,129,0.35)'}; background:${hasWarn ? 'rgba(245,158,11,0.10)' : 'rgba(16,185,129,0.10)'}; font-size:0.82rem; color:var(--text-main);">
                        <div style="font-weight:800; color:${hasWarn ? '#f59e0b' : '#10b981'}; margin-bottom:0.35rem;">
                            ${hasWarn ? `⚠ Restauração concluída com ${totalErrors.length} aviso(s)` : '✅ Restauração concluída com 100% de sucesso!'}
                        </div>
                        <div>• Tabelas processadas: <strong>${tablesInOrder.length}</strong> | Registros restaurados/atualizados: <strong>${totalApplied.toLocaleString('pt-BR')}</strong> | Vínculos reaplicados: <strong>${pass2Applied.toLocaleString('pt-BR')}</strong></div>
                        ${hasWarn ? `<details style="margin-top:0.5rem;"><summary style="cursor:pointer; font-weight:700; color:#fbbf24;">Ver detalhes dos avisos (${totalErrors.length})</summary><pre style="margin-top:0.4rem; max-height:160px; overflow:auto; font-size:0.72rem; white-space:pre-wrap; color:var(--text-muted);">${escHtml(totalErrors.slice(0, 40).join('\n'))}${totalErrors.length > 40 ? `\n... (+${totalErrors.length - 40} avisos)` : ''}</pre></details>` : ''}
                    </div>
                `;
            }

            const confirmInput = document.getElementById('backupRestoreConfirmInput');
            if (confirmInput) confirmInput.value = '';
        } catch (err) {
            console.error('[Backup] Erro na restauração:', err);
            setProgressUI('Restore', 0, `Erro na restauração: ${err.message}`);
            alert('Erro durante a restauração: ' + err.message);
        } finally {
            isBackupBusy = false;
            updateRestoreButtonState();
        }
    };

    // Exporta helpers puros para testes automatizados em Node
    globalScope.__backupManagerTestHooks = {
        BACKUP_MODULES,
        GLOBAL_RESTORE_ORDER,
        TABLE_META,
        buildBackupFilename,
        computeSha256Hex,
        topologicalSortSelfRef,
        prepareTwoPassRecords
    };
})(typeof window !== 'undefined' ? window : globalThis);
