const DIAS_PT = ['DOMINGO','SEGUNDA','TERÇA','QUARTA','QUINTA','SEXTA','SÁBADO'];
const TIPOS   = ['MONTAGEM','OPERACAO','DESMONTAGEM'];
const TIPOS_LABEL = {'MONTAGEM':'MONTAGEM','OPERACAO':'OPERAÇÃO','DESMONTAGEM':'DESMONTAGEM'};
let VEICULOS = carregarLista('escala_veiculos', ['Sprinter','HR','Uno','Caminhão','Caminhão grande','Van']);
let MEMBROS_PRESET = carregarLista('escala_membros', ['Raffa','Posoco','Edilson','Eduardo','Alan','Miguel','Giovana']);
// A senha não fica mais em texto puro. Observação: hash no front-end ainda não substitui Firebase Auth + regras do banco.
const SENHA_HASH = '267dc2b0e6a4f3f55f3db80ba8a66545928bbeec95e2e0860a7ae234f3e8d7f7';

let currentWeekStart = getMonday(new Date());
let currentMonthRef = new Date(new Date().getFullYear(), new Date().getMonth(), 1, 12, 0, 0);
let data = {};
let editMode = false; // começa sempre bloqueado
let db = null; // será atribuído pelo Firebase script
let searchTerm = '';
let memberFilter = '';
let clienteFilter = '';
let veiculoFilter = '';
let historyStack = [];
let persistTimer = null;
let diasOcultos = {};

// drag state
let dragSrcDay = null, dragSrcIdx = null;

// ── Lock / Unlock ──────────────────────────────────────────────────────────
function onToggleClick() {
  if (!editMode) {
    // Está bloqueado — pede senha para liberar
    document.getElementById('senhaInput').value = '';
    document.getElementById('senhaErro').textContent = '';
    document.getElementById('modalSenha').classList.add('open');
    setTimeout(function() { document.getElementById('senhaInput').focus(); }, 100);
  } else {
    // Está liberado — bloqueia direto
    setEditMode(false);
  }
}

async function sha256Hex(text) {
  const dataBytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', dataBytes);
  return Array.from(new Uint8Array(digest)).map(function(b) { return b.toString(16).padStart(2, '0'); }).join('');
}

async function confirmarSenha() {
  const val = document.getElementById('senhaInput').value;
  const hash = await sha256Hex(val);
  if (hash === SENHA_HASH) {
    document.getElementById('modalSenha').classList.remove('open');
    setEditMode(true);
  } else {
    document.getElementById('senhaErro').textContent = '❌ Senha incorreta. Tente novamente.';
    document.getElementById('senhaInput').value = '';
    document.getElementById('senhaInput').focus();
  }
}

function fecharModalSenha() {
  document.getElementById('modalSenha').classList.remove('open');
  // Volta o toggle para off pois não confirmou
  document.getElementById('toggleEdit').checked = false;
}


function aplicarBloqueioTabela() {
  var grid = document.getElementById('daysGrid');
  if (!grid) return;

  grid.querySelectorAll('input, textarea').forEach(function(el) {
    el.readOnly = !editMode;
    if (!editMode) {
      el.setAttribute('tabindex', '-1');
      el.blur();
    } else {
      el.removeAttribute('tabindex');
    }
  });

  grid.querySelectorAll('select').forEach(function(el) {
    el.disabled = !editMode;
    if (!editMode) {
      el.setAttribute('tabindex', '-1');
      el.blur();
    } else {
      el.removeAttribute('tabindex');
    }
  });

  grid.querySelectorAll('.event-card').forEach(function(card) {
    card.setAttribute('draggable', editMode ? 'true' : 'false');
  });
}

function setEditMode(on) {
  editMode = on;
  document.getElementById('toggleEdit').checked = on;
  if (on) {
    document.body.classList.remove('view-mode');
    document.getElementById('lockStatus').textContent = '🟢 Editando';
    document.getElementById('lockStatus').className = 'lock-status unlocked';
    document.getElementById('toggleLabel').textContent = 'Edição';
  } else {
    document.body.classList.add('view-mode');
    document.getElementById('lockStatus').textContent = '🔒 Bloqueado';
    document.getElementById('lockStatus').className = 'lock-status locked';
    document.getElementById('toggleLabel').textContent = 'Edição';
  }
  aplicarBloqueioTabela();
}

// Fechar modal ao clicar fora
document.getElementById('modalSenha').addEventListener('click', function(e) {
  if (e.target === this) fecharModalSenha();
});


function toggleDiaOculto(dateKey) {
  if (!dateKey) return;
  diasOcultos[dateKey] = !diasOcultos[dateKey];
  render();
}

function isDiaOculto(dateKey) {
  return !!diasOcultos[dateKey];
}

function ocultarTodosDias() {
  getWeekData().forEach(function(day) {
    if (day && day.date) diasOcultos[day.date] = true;
  });
  render();
}

function mostrarTodosDias() {
  getWeekData().forEach(function(day) {
    if (day && day.date) diasOcultos[day.date] = false;
  });
  render();
}


// ── Data ───────────────────────────────────────────────────────────────────
function getMonday(d) {
  const dt = new Date(d), day = dt.getDay();
  dt.setDate(dt.getDate() - day + (day === 0 ? -6 : 1));
  dt.setHours(0,0,0,0); return dt;
}
function weekKey(d) { var y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), day=String(d.getDate()).padStart(2,'0'); return y+'-'+m+'-'+day; }

function loadData() {
  // Mantido para compatibilidade — carregamento real é feito pelo listener do Firebase abaixo
  try { data = JSON.parse(localStorage.getItem('escala_data') || '{}'); } catch(e) { data = {}; }
}

function carregarLista(chave, padrao) {
  try {
    var salvo = JSON.parse(localStorage.getItem(chave) || 'null');
    return Array.isArray(salvo) && salvo.length ? salvo : padrao.slice();
  } catch(e) { return padrao.slice(); }
}
function salvarCadastros() {
  localStorage.setItem('escala_veiculos', JSON.stringify(VEICULOS));
  localStorage.setItem('escala_membros', JSON.stringify(MEMBROS_PRESET));
  atualizarDatalists();
  atualizarFiltroMembros();
}
function pushHistory(label) {
  if (!editMode) return;
  historyStack.push({ label: label || 'alteração', data: JSON.stringify(data) });
  if (historyStack.length > 20) historyStack.shift();
}
function undoLast() {
  if (!editMode) return;
  var item = historyStack.pop();
  if (!item) { alert('Não há alterações para desfazer.'); return; }
  try { data = JSON.parse(item.data); localStorage.setItem('escala_data', JSON.stringify(data)); render(); }
  catch(e) { alert('Não foi possível desfazer.'); }
}
function markEventUpdated(ev) {
  if (!ev) return;
  var agora = new Date().toISOString();
  if (!ev.id) ev.id = gerarIdEvento();
  if (!ev.createdAt) ev.createdAt = agora;
  ev.updatedAt = agora;
  ev.lastModified = agora;
}
function gerarIdEvento() { return 'ev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); }
function formatAuditDate(iso) { if (!iso) return '—'; try { return new Date(iso).toLocaleString('pt-BR'); } catch(e) { return iso; } }
function scheduleLocalPersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(function() {
    try { localStorage.setItem('escala_data', JSON.stringify(data)); } catch(e) {}
  }, 500);
}
function atualizarDatalists() {
  var oldV = document.getElementById('veiculos-list'); if (oldV) oldV.remove();
  var oldM = document.getElementById('membros-list'); if (oldM) oldM.remove();
  document.body.insertAdjacentHTML('beforeend',
    '<datalist id="veiculos-list">' + VEICULOS.map(function(v) { return '<option value="' + escHtml(v) + '">'; }).join('') + '</datalist>' +
    '<datalist id="membros-list">' + MEMBROS_PRESET.map(function(m) { return '<option value="' + escHtml(m) + '">'; }).join('') + '</datalist>'
  );
}
function atualizarFiltroMembros() {
  var membros = MEMBROS_PRESET.slice(), clientes = [], veiculos = VEICULOS.slice();
  Object.keys(data || {}).forEach(function(k) { (data[k] || []).forEach(function(dia) { (dia.events || []).forEach(function(ev) {
    (ev.equipe || []).forEach(function(m) { if (membros.indexOf(m) === -1) membros.push(m); });
    var cliente = String(ev.nome || '').trim(); if (cliente && clientes.indexOf(cliente) === -1) clientes.push(cliente);
    [ev.veiculo, ev.veiculo2].forEach(function(v) { v = String(v || '').trim(); if (v && veiculos.indexOf(v) === -1) veiculos.push(v); });
  }); }); });
  function fillSelect(id, atual, label, itens) { var sel = document.getElementById(id); if (!sel) return; sel.innerHTML = '<option value="">' + label + '</option>' + itens.sort().map(function(x) { return '<option value="' + escHtml(x) + '">' + escHtml(x) + '</option>'; }).join(''); sel.value = atual || ''; }
  fillSelect('memberFilter', memberFilter, 'Todos os membros', membros);
  fillSelect('clienteFilter', clienteFilter, 'Todos os clientes', clientes);
  fillSelect('veiculoFilter', veiculoFilter, 'Todos os veículos', veiculos);
}
function onSearchInput(v) { searchTerm = (v || '').trim().toLowerCase(); render(); }
function onMemberFilter(v) { memberFilter = v || ''; render(); }
function onClienteFilter(v) { clienteFilter = v || ''; render(); }
function onVeiculoFilter(v) { veiculoFilter = v || ''; render(); }
function limparFiltros() {
  searchTerm = ''; memberFilter = ''; clienteFilter = ''; veiculoFilter = '';
  var s = document.getElementById('globalSearch'); if (s) s.value = '';
  ['memberFilter','clienteFilter','veiculoFilter'].forEach(function(id){ var el = document.getElementById(id); if (el) el.value = ''; });
  render();
}
function eventMatches(ev) {
  var okMember = !memberFilter || ((ev.equipe || []).indexOf(memberFilter) !== -1); if (!okMember) return false;
  if (clienteFilter && String(ev.nome || '') !== clienteFilter) return false;
  if (veiculoFilter && String(ev.veiculo || '') !== veiculoFilter && String(ev.veiculo2 || '') !== veiculoFilter) return false;
  if (!searchTerm) return true;
  var hay = [ev.nome, ev.tipo, ev.horario, ev.horario_saida, ev.endereco, ev.veiculo, ev.veiculo2, ev.observacoes, (ev.equipe || []).join(' ')].join(' ').toLowerCase();
  return hay.indexOf(searchTerm) !== -1;
}
function buscarGlobal() {
  var termo = (document.getElementById('globalSearch') || {}).value || '';
  searchTerm = termo.trim().toLowerCase();
  if (!searchTerm && !memberFilter) { alert('Digite algo na busca ou selecione um membro.'); return; }
  var achados = [];
  Object.keys(data || {}).sort().forEach(function(k) {
    (data[k] || []).forEach(function(dia) {
      (dia.events || []).forEach(function(ev) {
        if (eventMatches(ev)) achados.push({ semana: k, dia: dia.date, nome: ev.nome || '(sem nome)' });
      });
    });
  });
  if (!achados.length) { alert('Nenhum evento encontrado.'); return; }
  var primeiro = achados[0];
  currentWeekStart = getMonday(new Date(primeiro.semana + 'T12:00:00'));
  render();
  alert(achados.length + ' evento(s) encontrado(s). Navegando para a primeira semana: ' + primeiro.semana + '.');
}
function cloneWeek() {
  if (!editMode) return;
  var origemKey = weekKey(currentWeekStart);
  var origem = JSON.parse(JSON.stringify(getWeekData()));
  if (!origem.length) { alert('A semana atual não tem dias para clonar.'); return; }
  var destinoStr = prompt('Informe a segunda-feira da semana de destino (AAAA-MM-DD):');
  if (!destinoStr) return;
  var destino = getMonday(new Date(destinoStr + 'T12:00:00'));
  if (isNaN(destino.getTime())) { alert('Data inválida.'); return; }
  var destKey = weekKey(destino);
  if (data[destKey] && data[destKey].length && !confirm('A semana de destino já tem dados. Substituir?')) return;
  pushHistory('clonar semana');
  var diff = destino.getTime() - currentWeekStart.getTime();
  data[destKey] = origem.map(function(dia) {
    var nd = new Date(new Date(dia.date + 'T12:00:00').getTime() + diff);
    dia.date = nd.toISOString().slice(0,10);
    (dia.events || []).forEach(function(ev) { markEventUpdated(ev); });
    return dia;
  });
  currentWeekStart = destino;
  scheduleLocalPersist();
  render();
}
function editarCadastros() {
  if (!editMode) return;
  var membros = prompt('Membros cadastrados (separe por vírgula):', MEMBROS_PRESET.join(', '));
  if (membros === null) return;
  var veiculos = prompt('Veículos cadastrados (separe por vírgula):', VEICULOS.join(', '));
  if (veiculos === null) return;
  MEMBROS_PRESET = membros.split(',').map(function(x){ return x.trim(); }).filter(Boolean);
  VEICULOS = veiculos.split(',').map(function(x){ return x.trim(); }).filter(Boolean);
  salvarCadastros();
  render();
}


function saveData() {
  if (!editMode) return;
  // Salva no Firebase (nuvem)
  if (db && db.salvar) {
    db.salvar(data).then(function() {
      console.log('Firebase: dados salvos');
    }).catch(function(err) {
      console.error('Firebase erro:', err);
      localStorage.setItem('escala_data', JSON.stringify(data));
    });
  } else {
    localStorage.setItem('escala_data', JSON.stringify(data));
  }
  // Também baixa o arquivo HTML no computador (mantido)
  const snapshot = document.documentElement.outerHTML.replace('let data = {};', 'let data = ' + JSON.stringify(data) + ';');
  const blob = new Blob([snapshot], { type: 'text/html;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  const end  = new Date(currentWeekStart.getTime() + 6 * 86400000);
  a.href     = url;
  a.download = 'escala_' + currentWeekStart.toISOString().slice(0,10) + '_a_' + end.toISOString().slice(0,10) + '.html';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
  const btn = document.getElementById('btnSalvar');
  btn.textContent = '✅ Salvo na nuvem!';
  setTimeout(function() { btn.textContent = '💾 Salvar arquivo'; }, 2000);
}

function backupJSON() {
  if (!editMode) return;
  localStorage.setItem('escala_data', JSON.stringify(data));
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = 'backup_escala_' + new Date().toISOString().slice(0,10) + '.json';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(function() { document.body.removeChild(a); URL.revokeObjectURL(url); }, 3000);
  const btn = document.getElementById('btnBackup');
  btn.textContent = '✅ Backup salvo!';
  setTimeout(function() { btn.textContent = '🗂️ Baixar JSON'; }, 2000);
}

function restaurarJSON(input) {
  if (!editMode) return;
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const parsed = JSON.parse(e.target.result);
      if (typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalido');

      // Normaliza o JSON: garante que cada dia tenha campo events,
      // e recalcula a chave da semana baseado na data real dos dias
      var normalizado = {};

      Object.keys(parsed).forEach(function(chaveOriginal) {
        var dias = parsed[chaveOriginal];
        if (!Array.isArray(dias)) return;

        dias.forEach(function(dia) {
          if (!dia || !dia.date) return;

          // Garante que events existe e é array
          if (!dia.events) dia.events = [];
          if (!Array.isArray(dia.events)) dia.events = [];

          // Calcula a segunda-feira correta da semana deste dia
          var d = new Date(dia.date + 'T12:00:00');
          var dow = d.getDay(); // 0=dom
          var diff = dow === 0 ? -6 : 1 - dow;
          var seg = new Date(d);
          seg.setDate(d.getDate() + diff);
          var chaveCorreta = seg.toISOString().slice(0, 10);

          if (!normalizado[chaveCorreta]) normalizado[chaveCorreta] = [];

          // Evita duplicar o mesmo dia na mesma semana
          var jaExiste = normalizado[chaveCorreta].some(function(x) { return x.date === dia.date; });
          if (!jaExiste) normalizado[chaveCorreta].push(dia);
        });

        // Ordena os dias de cada semana por data
        Object.keys(normalizado).forEach(function(k) {
          normalizado[k].sort(function(a, b) { return a.date > b.date ? 1 : -1; });
        });
      });

      var nSemanas = Object.keys(normalizado).length;
      if (nSemanas === 0) {
        alert('Nenhum dado valido encontrado no arquivo.');
        input.value = '';
        return;
      }

      var msg = 'Restaurar backup "' + file.name + '"? ' + nSemanas + ' semana(s) encontrada(s). Os dados serao mesclados com os atuais.';
      if (confirm(msg)) {
        // Mescla: para cada semana do backup, mescla os dias sem sobrescrever dias locais que nao estejam no backup
        Object.keys(normalizado).forEach(function(k) {
          if (!data[k]) {
            data[k] = normalizado[k];
          } else {
            normalizado[k].forEach(function(diaBackup) {
              var idx = data[k].findIndex(function(x) { return x.date === diaBackup.date; });
              if (idx === -1) {
                data[k].push(diaBackup);
              } else {
                data[k][idx] = diaBackup; // backup tem prioridade
              }
            });
            data[k].sort(function(a, b) { return a.date > b.date ? 1 : -1; });
          }
        });

        localStorage.setItem('escala_data', JSON.stringify(data));

        // Navega para a semana mais recente do backup
        var semanas = Object.keys(normalizado).sort();
        var ultimaSem = semanas[semanas.length - 1];
        currentWeekStart = getMonday(new Date(ultimaSem + 'T12:00:00'));

        render();
        alert('Backup restaurado! ' + nSemanas + ' semana(s) carregada(s). Navegando para a semana mais recente.');
      }
    } catch(err) {
      alert('Erro ao restaurar: ' + err.message + ' Verifique se o arquivo e um backup valido.');
    }
    input.value = '';
  };
  reader.readAsText(file);
}

function toggleTheme() {
  var isLight = document.body.classList.toggle("light-mode");
  var btn = document.getElementById("btnTheme");
  btn.textContent = isLight ? "🌑 Modo escuro" : "🌙 Modo claro";
  localStorage.setItem("escala_tema", isLight ? "light" : "dark");
}

function prepararCloneParaPDF(root) {
  // Remove controles que só fazem sentido na tela/edição antes de gerar o arquivo.
  root.querySelectorAll('.edit-only, .tipo-faixa-right, .add-member-row, .day-actions, .drag-handle').forEach(function(el) {
    el.remove();
  });

  // Troca inputs/textarea/select por texto fixo, garantindo que o PDF baixe como folha limpa.
  root.querySelectorAll('input, textarea, select').forEach(function(el) {
    var valor = '';
    if (el.tagName === 'SELECT') {
      valor = el.options[el.selectedIndex] ? el.options[el.selectedIndex].text : el.value;
    } else {
      valor = el.value || '';
    }
    var box = document.createElement('div');
    box.textContent = valor || '—';
    box.className = 'pdf-field-value';
    el.parentNode.replaceChild(box, el);
  });

  root.querySelectorAll('[draggable]').forEach(function(el) { el.removeAttribute('draggable'); });
  return root;
}

function criarFontePDF() {
  const end = new Date(currentWeekStart.getTime() + 6 * 86400000);
  const wrap = document.createElement('div');
  wrap.id = 'pdfExportSource';
  wrap.style.position = 'fixed';
  wrap.style.left = '-10000px';
  wrap.style.top = '0';
  wrap.style.width = '794px';
  wrap.style.background = '#ffffff';
  wrap.style.color = '#111111';
  wrap.style.padding = '18px';
  wrap.style.fontFamily = 'DM Sans, Arial, sans-serif';
  wrap.style.zIndex = '-1';

  const titulo = document.createElement('div');
  titulo.textContent = 'ESCALA SEMANAL — ' + formatDate(currentWeekStart) + ' a ' + formatDate(end);
  titulo.style.textAlign = 'center';
  titulo.style.fontFamily = 'Bebas Neue, Arial, sans-serif';
  titulo.style.fontSize = '28px';
  titulo.style.letterSpacing = '3px';
  titulo.style.fontWeight = '700';
  titulo.style.borderBottom = '2px solid #111';
  titulo.style.paddingBottom = '8px';
  titulo.style.marginBottom = '14px';
  wrap.appendChild(titulo);

  const clone = document.getElementById('daysGrid').cloneNode(true);
  prepararCloneParaPDF(clone);
  wrap.appendChild(clone);

  const style = document.createElement('style');
  style.textContent = `
    #pdfExportSource .days-grid { display:flex; flex-direction:column; gap:10px; }
    #pdfExportSource .day-card { border:1.5px solid #333; border-radius:6px; overflow:hidden; break-inside:avoid; page-break-inside:avoid; background:#fff; margin-bottom:10px; }
    #pdfExportSource .day-header { background:#222; color:#fff; padding:8px 12px; border-bottom:1px solid #333; display:flex; align-items:center; gap:12px; }
    #pdfExportSource .day-badge { color:#fff; font-size:18px; min-width:120px; font-weight:700; letter-spacing:2px; }
    #pdfExportSource .events-grid { display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; padding:8px; }
    #pdfExportSource .event-card { border:1px solid #bbb; background:#fafafa; border-radius:5px; break-inside:avoid; page-break-inside:avoid; overflow:hidden; }
    #pdfExportSource .tipo-faixa { padding:4px 7px; font-size:10px; border-radius:0; display:flex; align-items:center; justify-content:space-between; font-weight:700; letter-spacing:1px; }
    #pdfExportSource .tipo-MONTAGEM { background:#b8860b !important; color:#fff !important; }
    #pdfExportSource .tipo-OPERACAO { background:#1a3a80 !important; color:#fff !important; }
    #pdfExportSource .tipo-DESMONTAGEM { background:#1a5a2a !important; color:#fff !important; }
    #pdfExportSource .tipo-CUSTOM { background:#8b0000 !important; color:#fff !important; }
    #pdfExportSource .event-body { padding:6px 8px 8px; }
    #pdfExportSource label { color:#555; font-size:9px; font-weight:700; text-transform:uppercase; letter-spacing:.8px; margin-bottom:2px; display:block; }
    #pdfExportSource .field-group { margin-bottom:6px; }
    #pdfExportSource .pdf-field-value { color:#111; font-size:11px; min-height:13px; white-space:pre-wrap; word-break:break-word; }
    #pdfExportSource .veiculo-row { display:flex; gap:6px; }
    #pdfExportSource .veiculo-row .field-group { flex:1; }
    #pdfExportSource .team-tags { display:flex; flex-direction:column; gap:2px; }
    #pdfExportSource .team-tag { font-size:10px; padding:2px 7px; width:100%; border-radius:4px; border:1px solid #808080; }
    #pdfExportSource .empty-state { color:#666; padding:12px; text-align:center; font-size:12px; }
  `;
  wrap.appendChild(style);
  document.body.appendChild(wrap);
  return wrap;
}

function imprimirEscala() {
  const end = new Date(currentWeekStart.getTime() + 6 * 86400000);
  const ph = document.getElementById('printHeader');
  if (ph) {
    ph.textContent = 'ESCALA SEMANAL — ' + formatDate(currentWeekStart) + ' a ' + formatDate(end);
  }
  window.print();
}

function exportPDF() {
  flushPendingInputs();
  localStorage.setItem('escala_data', JSON.stringify(data));

  const btn = document.getElementById('btnPDF');
  const textoOriginal = btn.textContent;
  const end = new Date(currentWeekStart.getTime() + 6 * 86400000);
  const filename = 'escala_' + currentWeekStart.toISOString().slice(0,10) + '_a_' + end.toISOString().slice(0,10) + '.pdf';

  const jsPDFCtor = window.jspdf && window.jspdf.jsPDF;
  if (!jsPDFCtor) {
    alert('Não foi possível carregar o gerador de PDF. Verifique a conexão com a internet e tente novamente.');
    return;
  }

  btn.textContent = '⏳ Gerando PDF...';
  btn.disabled = true;

  try {
    const pdf = new jsPDFCtor({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const margin = 10;
    const usableW = pageW - margin * 2;
    let y = 12;

    function stripAccents(str) {
      return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    function safe(str) {
      return stripAccents(str || '—');
    }
    function ensurePage(extra) {
      if (y + extra > pageH - margin) {
        pdf.addPage();
        y = 12;
      }
    }
    function tipoColor(tipo) {
      const t = String(tipo || '').toUpperCase();
      if (t.indexOf('MONTAGEM') !== -1) return [184, 134, 11];
      if (t.indexOf('DESMONTAGEM') !== -1) return [26, 90, 42];
      if (t.indexOf('OPERACAO') !== -1 || t.indexOf('OPERA') !== -1) return [26, 58, 128];
      return [139, 0, 0];
    }
    function memberStyle(nome) {
      const key = String(nome || '').trim();
      const estilos = {
        'Raffa':   { bg:[26, 58, 122],  border:[74, 122, 255], text:[160, 196, 255] },
        'Posoco':  { bg:[13, 74, 26],   border:[58, 220, 106], text:[144, 255, 176] },
        'Edilson': { bg:[122, 26, 26],  border:[255, 74, 74],  text:[255, 170, 170] },
        'Eduardo': { bg:[122, 42, 80],  border:[255, 128, 176], text:[255, 192, 216] },
        'Alan':    { bg:[58, 26, 122],  border:[154, 96, 255], text:[200, 160, 255] },
        'Miguel':  { bg:[74, 42, 16],   border:[160, 96, 48],  text:[212, 160, 112] },
        'Giovana': { bg:[90, 74, 0],    border:[212, 192, 32], text:[255, 240, 128] }
      };
      return estilos[key] || { bg:[42, 42, 42], border:[128, 128, 128], text:[192, 192, 192] };
    }
    function textLines(txt, width) {
      return pdf.splitTextToSize(safe(txt), width);
    }
    function field(label, value, x, yy, w) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.5);
      pdf.setTextColor(80, 80, 80);
      pdf.text(safe(label).toUpperCase(), x, yy);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(20, 20, 20);
      const lines = textLines(value || '—', w);
      pdf.text(lines, x, yy + 3.3);
      return 4 + lines.length * 3.5;
    }

    // Titulo
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(15);
    pdf.setTextColor(20, 20, 20);
    pdf.text('ESCALA SEMANAL', pageW / 2, y, { align: 'center' });
    y += 6;
    pdf.setFontSize(10);
    pdf.text(formatDate(currentWeekStart) + ' a ' + formatDate(end), pageW / 2, y, { align: 'center' });
    y += 4;
    pdf.setDrawColor(30, 30, 30);
    pdf.line(margin, y, pageW - margin, y);
    y += 7;

    const days = getWeekData();
    if (!days.length) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(10);
      pdf.text('Nenhum dia cadastrado nesta semana.', margin, y);
    }

    days.forEach(function(day) {
      const d = new Date(day.date + 'T12:00:00');
      const dayTitle = formatDay(d) + ' - ' + d.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric' });
      const events = (day.events || []).filter(eventMatches);

      // Estimativa minima do bloco do dia
      ensurePage(18);
      pdf.setFillColor(34, 34, 34);
      pdf.rect(margin, y, usableW, 7, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(9);
      pdf.text(stripAccents(dayTitle), margin + 3, y + 4.8);
      y += 9;

      if (!events.length) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.setTextColor(100, 100, 100);
        pdf.text('Nenhum evento.', margin + 2, y + 4);
        y += 9;
        return;
      }

      const gap = 3;
      const cardW = (usableW - gap * 2) / 3;
      const xCols = [margin, margin + cardW + gap, margin + (cardW + gap) * 2];
      let rowCards = [];

      function measureCard(ev) {
        let h = 8; // faixa tipo
        h += 6; // padding inicial
        h += 7; // evento
        h += 7; // saida
        h += 7; // local
        h += 7; // endereco label minima
        h += Math.max(4, textLines(ev.endereco || '—', cardW - 8).length * 3.5);
        h += 7; // veiculos
        h += 7; // obs label minima
        h += Math.max(4, textLines(ev.observacoes || '—', cardW - 8).length * 3.5);
        h += Math.max(5, (ev.equipe || []).length * 4);
        h += 5;
        return Math.max(48, h);
      }

      function drawCard(ev, x, top, h) {
        pdf.setDrawColor(185, 185, 185);
        pdf.setFillColor(250, 250, 250);
        pdf.rect(x, top, cardW, h, 'FD');

        const c = tipoColor(ev.tipo);
        pdf.setFillColor(c[0], c[1], c[2]);
        pdf.rect(x, top, cardW, 7, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7);
        pdf.text(safe(ev.tipo || '—').toUpperCase(), x + 2, top + 4.6);

        let cy = top + 12;
        cy += field('Evento / Cliente', ev.nome, x + 3, cy, cardW - 6);
        cy += field('Saida', ev.horario_saida, x + 3, cy, cardW - 6);
        cy += field('No local', ev.horario, x + 3, cy, cardW - 6);
        cy += field('Endereco / Local', ev.endereco, x + 3, cy, cardW - 6);
        cy += field('Veiculo 1 / 2', [ev.veiculo, ev.veiculo2].filter(Boolean).join(' / ') || '—', x + 3, cy, cardW - 6);
        cy += field('Observacoes', ev.observacoes, x + 3, cy, cardW - 6);

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(6.5);
        pdf.setTextColor(80, 80, 80);
        pdf.text('EQUIPE', x + 3, cy);
        cy += 3.5;
        const equipe = ev.equipe && ev.equipe.length ? ev.equipe : ['—'];
        equipe.forEach(function(m) {
          if (cy + 3 > top + h - 2) return;
          const ms = memberStyle(m);
          pdf.setDrawColor(ms.border[0], ms.border[1], ms.border[2]);
          pdf.setFillColor(ms.bg[0], ms.bg[1], ms.bg[2]);
          pdf.roundedRect(x + 3, cy - 2.3, cardW - 6, 3.8, 0.8, 0.8, 'FD');
          pdf.setFont('helvetica', 'bold');
          pdf.setFontSize(7);
          pdf.setTextColor(ms.text[0], ms.text[1], ms.text[2]);
          pdf.text(safe(m), x + 5, cy + 0.4);
          cy += 4.2;
        });
      }

      events.forEach(function(ev, idx) {
        rowCards.push({ ev: ev, h: measureCard(ev) });
        if (rowCards.length === 3 || idx === events.length - 1) {
          const rowH = Math.max.apply(null, rowCards.map(function(c) { return c.h; }));
          ensurePage(rowH + 6);
          rowCards.forEach(function(c, i) { drawCard(c.ev, xCols[i], y, rowH); });
          y += rowH + 5;
          rowCards = [];
        }
      });
      y += 2;
    });

    pdf.save(filename);
    btn.textContent = '✅ PDF baixado';
  } catch (err) {
    console.error('Erro ao gerar PDF:', err);
    alert('Erro ao gerar o PDF: ' + err.message);
    btn.textContent = textoOriginal;
  } finally {
    setTimeout(function() { btn.textContent = '📄 Baixar PDF'; btn.disabled = false; }, 1800);
  }
}

function getWeekData() {
  const key = weekKey(currentWeekStart);
  if (!data[key]) data[key] = [];
  return data[key];
}
function setWeekData(d) { data[weekKey(currentWeekStart)] = d; }

function flushPendingInputs() {
  // Force blur on any focused input/select to trigger onchange before navigating
  var active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'SELECT' || active.tagName === 'TEXTAREA')) {
    active.blur();
  }
}

function changeWeek(dir) {
  flushPendingInputs();
  currentWeekStart = new Date(currentWeekStart.getTime() + dir * 7 * 86400000);
  render();
}
function formatDate(d) { return d.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric' }); }
function formatDay(d)  { return DIAS_PT[d.getDay()]; }
function updateWeekLabel() {
  var end = new Date(currentWeekStart.getTime() + 6 * 86400000);
  document.getElementById('weekLabel').textContent = formatDate(currentWeekStart) + ' – ' + formatDate(end);
  updateWeekSelect();
}

function updateWeekSelect() {
  var sel = document.getElementById('weekSelect');
  if (!sel) return;
  var semanas = Object.keys(data).filter(function(k) {
    var dias = data[k];
    return Array.isArray(dias) && dias.length > 0 && dias.some(function(d) {
      return d.events && d.events.length > 0;
    });
  }).sort();

  var atual = weekKey(currentWeekStart);
  sel.innerHTML = '<option value="">— ' + semanas.length + ' semana(s) —</option>';
  semanas.forEach(function(k) {
    var d = new Date(k + 'T12:00:00');
    var fim = new Date(d.getTime() + 6 * 86400000);
    var label = d.toLocaleDateString("pt-BR", {day:"2-digit",month:"2-digit"}) + ' a ' + fim.toLocaleDateString("pt-BR", {day:"2-digit",month:"2-digit",year:"2-digit"});
    var nEventos = 0;
    (data[k]||[]).forEach(function(dia) { nEventos += (dia.events||[]).length; });
    var opt = document.createElement('option');
    opt.value = k;
    opt.textContent = label + ' (' + nEventos + ' evento' + (nEventos !== 1 ? 's' : '') + ')';
    if (k === atual) opt.selected = true;
    sel.appendChild(opt);
  });
}

function irParaSemana(key) {
  if (!key) return;
  flushPendingInputs();
  currentWeekStart = getMonday(new Date(key + 'T12:00:00'));
  render();
}

function addDay() {
  if (!editMode) return;
  const days = getWeekData();
  const nd = days.length > 0 ? new Date(days[days.length-1].date + 'T12:00:00') : new Date(currentWeekStart);
  if (days.length > 0) nd.setDate(nd.getDate() + 1);
  pushHistory('adicionar dia');
  days.push({ date: nd.toISOString().slice(0,10), events: [] });
  setWeekData(days); render();
}
function removeDay(i) {
  if (!editMode) return;
  if (!confirm('Remover este dia?')) return;
  pushHistory('remover dia');
  const days = getWeekData(); days.splice(i, 1); setWeekData(days); scheduleLocalPersist(); render();
}
function addEvent(di) {
  if (!editMode) return;
  const days = getWeekData();
  pushHistory('adicionar evento');
  var agora = new Date().toISOString();
  days[di].events.push({ id:gerarIdEvento(), nome:'', tipo:'MONTAGEM', horario:'', horario_saida:'', endereco:'', veiculo:'', veiculo2:'', observacoes:'', equipe:[], createdAt: agora, updatedAt: agora, lastModified: agora });
  setWeekData(days); render();
}
function cloneEvent(di, ei) {
  if (!editMode) return;
  const days = getWeekData();
  pushHistory('clonar evento');
  const clone = JSON.parse(JSON.stringify(days[di].events[ei]));
  clone.nome = clone.nome ? clone.nome + ' (cópia)' : '(cópia)';
  markEventUpdated(clone);
  days[di].events.splice(ei + 1, 0, clone);
  setWeekData(days); render();
}
function removeEvent(di, ei) {
  if (!editMode) return;
  pushHistory('remover evento');
  const days = getWeekData(); days[di].events.splice(ei, 1); setWeekData(days); scheduleLocalPersist(); render();
}
function updateField(di, ei, field, value) {
  if (!editMode) return;
  const days = getWeekData();
  var ev = days[di].events[ei];
  var oldValue = ev[field];
  ev[field] = value;
  if ((field === 'horario' || field === 'horario_saida') && !confirmarConflitoMover(ev, di, ei)) { ev[field] = oldValue; render(); return; }
  markEventUpdated(ev); setWeekData(days); scheduleLocalPersist();
  if (field === 'tipo' || field === 'nome' || field === 'veiculo' || field === 'veiculo2') render();
}
function openTipoDropdown(inp, di, ei) {
  var dd = document.getElementById('tipo_dd_' + di + '_' + ei);
  if (dd) dd.classList.add('open');
}
function closeTipoDropdown(inp) {
  // Small delay so onmousedown (pickTipo) fires before blur hides dropdown
  setTimeout(function() {
    var wrap = inp.closest('.tipo-combo-wrap');
    if (wrap) { var dd = wrap.querySelector('.tipo-combo-dropdown'); if (dd) dd.classList.remove('open'); }
  }, 150);
}
function pickTipo(e, di, ei, value) {
  e.preventDefault();
  var inp = document.getElementById('tipo_inp_' + di + '_' + ei);
  if (inp) inp.value = TIPOS_LABEL[value] || value;
  var days = getWeekData(); days[di].events[ei]['tipo'] = value; markEventUpdated(days[di].events[ei]); setWeekData(days); scheduleLocalPersist();
  render();
}
function onTipoInput(inp, di, ei) {
  if (!editMode) return;
  var value = inp.value;
  var days = getWeekData(); days[di].events[ei]['tipo'] = value; markEventUpdated(days[di].events[ei]); setWeekData(days); scheduleLocalPersist();
  // Update bar color in-place without full re-render to preserve focus
  var card = inp.closest('.event-card');
  if (card) {
    var faixa = card.querySelector('.tipo-faixa');
    var label = card.querySelector('.tipo-faixa-left span:last-child');
    if (faixa) faixa.className = 'tipo-faixa ' + getTipoClass(value);
    if (label) label.textContent = value;
  }
}
function updateDayDate(di, value) {
  if (!editMode) return;
  pushHistory('alterar data');
  const days = getWeekData(); days[di].date = value; setWeekData(days); scheduleLocalPersist();
}
function addMember(di, ei) {
  if (!editMode) return;
  const inp = document.getElementById('inp_' + di + '_' + ei);
  const name = inp.value.trim(); if (!name) return;
  const days = getWeekData();
  if (!days[di].events[ei].equipe) days[di].events[ei].equipe = [];
  pushHistory('adicionar membro');
  days[di].events[ei].equipe.push(name);
  if (!confirmarConflitoMover(days[di].events[ei], di, ei)) { days[di].events[ei].equipe.pop(); render(); return; }
  markEventUpdated(days[di].events[ei]);
  inp.value = ''; setWeekData(days); render();
}
function onMemberInput(inp, di, ei) {
  // Auto-add immediately when user picks a preset from the datalist
  if (MEMBROS_PRESET.indexOf(inp.value.trim()) !== -1) {
    addMember(di, ei);
  }
}
function addMemberPreset(di, ei, name) {
  if (!editMode) return;
  const days = getWeekData();
  if (!days[di].events[ei].equipe) days[di].events[ei].equipe = [];
  pushHistory('adicionar membro');
  days[di].events[ei].equipe.push(name);
  if (!confirmarConflitoMover(days[di].events[ei], di, ei)) { days[di].events[ei].equipe.pop(); render(); return; }
  markEventUpdated(days[di].events[ei]);
  setWeekData(days); render();
}
function removeMember(di, ei, mi) {
  if (!editMode) return;
  pushHistory('remover membro');
  const days = getWeekData(); days[di].events[ei].equipe.splice(mi, 1); markEventUpdated(days[di].events[ei]); setWeekData(days); scheduleLocalPersist(); render();
}
function clearWeek() {
  if (!editMode) return;
  if (!confirm('Limpar todos os dados desta semana?')) return;
  pushHistory('limpar semana');
  data[weekKey(currentWeekStart)] = []; scheduleLocalPersist(); render();
}
function newWeekTemplate() {
  if (!editMode) return;
  const days = getWeekData();
  if (days.length && !confirm('Substituir semana atual por template?')) return;
  pushHistory('nova semana template');
  const t = [];
  // Gera o template de SEGUNDA a DOMINGO.
  // currentWeekStart já representa a segunda-feira da semana atual.
  for (let i = 0; i <= 6; i++) {
    const d = new Date(currentWeekStart.getTime() + i * 86400000);
    t.push({ date: d.toISOString().slice(0,10), events: [] });
  }
  setWeekData(t); scheduleLocalPersist(); render();
}

// ── Drag & Drop / mover eventos ─────────────────────────────────────────────
function eventosMesmoHorario(a, b) {
  var ha = (a && (a.horario || a.horario_saida) || '').trim();
  var hb = (b && (b.horario || b.horario_saida) || '').trim();
  return ha && hb && ha === hb;
}
function equipesEmComum(a, b) {
  var ea = (a && a.equipe || []).map(function(x){ return String(x).trim().toLowerCase(); }).filter(Boolean);
  var eb = (b && b.equipe || []).map(function(x){ return String(x).trim().toLowerCase(); }).filter(Boolean);
  return ea.filter(function(x){ return eb.indexOf(x) !== -1; });
}
function conflitoMoverEvento(evento, destinoDi, ignorarEi) {
  var days = getWeekData();
  var destino = days[destinoDi];
  if (!destino || !Array.isArray(destino.events)) return null;
  for (var i = 0; i < destino.events.length; i++) {
    if (i === ignorarEi) continue;
    var outro = destino.events[i];
    var equipeDuplicada = equipesEmComum(evento, outro);
    if (equipeDuplicada.length && eventosMesmoHorario(evento, outro)) {
      return {
        evento: outro,
        membros: equipeDuplicada,
        horario: evento.horario || evento.horario_saida || 'sem horário'
      };
    }
  }
  return null;
}
function confirmarConflitoMover(evento, destinoDi, ignorarEi) {
  var conflito = conflitoMoverEvento(evento, destinoDi, ignorarEi);
  if (!conflito) return true;
  var nome = conflito.evento.nome || '(sem cliente)';
  var membros = conflito.membros.join(', ');
  return confirm('Aviso de conflito: ' + membros + ' já está em outro evento no mesmo horário (' + conflito.horario + ') no dia de destino: "' + nome + '".\n\nDeseja mover mesmo assim?');
}
function listarConflitosSemana() {
  var conflitos = [], days = getWeekData();
  days.forEach(function(dia, di) { var eventos = dia.events || []; for (var i=0;i<eventos.length;i++){ for (var j=i+1;j<eventos.length;j++){ var membros = equipesEmComum(eventos[i], eventos[j]); if (membros.length && eventosMesmoHorario(eventos[i], eventos[j])) conflitos.push({dia:dia.date, di:di, a:i, b:j, membros:membros, horario:eventos[i].horario || eventos[i].horario_saida || 'sem horário'}); } } });
  return conflitos;
}
function eventoTemConflito(di, ei) { return listarConflitosSemana().some(function(c){ return c.di === di && (c.a === ei || c.b === ei); }); }
function verificarConflitosSemana() {
  var conflitos = listarConflitosSemana();
  if (!conflitos.length) { alert('Nenhum conflito de equipe e horário encontrado nesta semana.'); render(); return; }
  var msg = conflitos.slice(0, 12).map(function(c){ var d = new Date(c.dia + 'T12:00:00'); return formatDay(d) + ' ' + d.toLocaleDateString('pt-BR') + ' • ' + c.horario + ' • ' + c.membros.join(', '); }).join('\n');
  alert('Conflitos encontrados: ' + conflitos.length + '\n\n' + msg + (conflitos.length > 12 ? '\n...' : ''));
  render();
}
function moverEvento(diaOrigem, idxOrigem, diaDestino, idxDestino) {
  if (!editMode) return false;
  var days = getWeekData();
  if (!days[diaOrigem] || !days[diaDestino]) return false;
  if (!days[diaOrigem].events || !days[diaDestino].events) return false;
  if (diaOrigem === diaDestino && idxOrigem === idxDestino) return false;

  var evento = days[diaOrigem].events[idxOrigem];
  if (!evento) return false;

  var ignorarEi = diaOrigem === diaDestino ? idxOrigem : -1;
  if (!confirmarConflitoMover(evento, diaDestino, ignorarEi)) return false;

  pushHistory(diaOrigem === diaDestino ? 'reordenar evento' : 'mover evento entre dias');

  var moved = days[diaOrigem].events.splice(idxOrigem, 1)[0];
  if (diaOrigem !== diaDestino) {
    // Mantém o mesmo objeto/id e todos os dados; atualiza só a data do evento para refletir o novo dia.
    moved.date = days[diaDestino].date;
    moved.data = days[diaDestino].date;
  }
  markEventUpdated(moved);

  var destinoEvents = days[diaDestino].events;
  if (diaOrigem === diaDestino && idxOrigem < idxDestino) idxDestino--;
  if (idxDestino === undefined || idxDestino === null || idxDestino < 0 || idxDestino > destinoEvents.length) idxDestino = destinoEvents.length;
  destinoEvents.splice(idxDestino, 0, moved);

  setWeekData(days);
  scheduleLocalPersist();
  render();
  return true;
}
function moverEventoMenu(di, ei, destinoDi) {
  destinoDi = parseInt(destinoDi, 10);
  if (isNaN(destinoDi) || destinoDi === di) return;
  moverEvento(di, ei, destinoDi, null);
}
function onDragStart(e, di, ei) {
  if (!editMode) { e.preventDefault(); return; }
  dragSrcDay = di; dragSrcIdx = ei;
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', di + ':' + ei); } catch(err) {}
  e.currentTarget.classList.add('dragging');
}
function onDragEnd(e) {
  if (e && e.currentTarget) e.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.event-card').forEach(function(c) { c.classList.remove('drag-over'); });
  document.querySelectorAll('.events-grid').forEach(function(c) { c.classList.remove('day-drop-target'); });
}
function onDragOver(e, di, ei) {
  if (!editMode) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('.event-card').forEach(function(c) { c.classList.remove('drag-over'); });
  document.querySelectorAll('.events-grid').forEach(function(c) { c.classList.remove('day-drop-target'); });
  if (e.currentTarget && e.currentTarget.classList.contains('event-card')) e.currentTarget.classList.add('drag-over');
}
function onDayDragOver(e, di) {
  if (!editMode) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('.events-grid').forEach(function(c) { c.classList.remove('day-drop-target'); });
  e.currentTarget.classList.add('day-drop-target');
}
function onDayDragLeave(e) {
  if (!editMode) return;
  if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('day-drop-target');
}
function onDrop(e, di, ei) {
  if (!editMode) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.currentTarget) e.currentTarget.classList.remove('drag-over');
  moverEvento(dragSrcDay, dragSrcIdx, di, ei);
}
function onDayDrop(e, di) {
  if (!editMode) return;
  e.preventDefault();
  e.currentTarget.classList.remove('day-drop-target');
  moverEvento(dragSrcDay, dragSrcIdx, di, null);
}

// ── Helpers ─────────────────────────────────────────────────────────────────
function getTipoClass(tipo) {
  var t = (tipo||'').toUpperCase().replace('Ã','A').replace('Ç','C');
  if (t === 'MONTAGEM') return 'tipo-MONTAGEM';
  if (t === 'DESMONTAGEM') return 'tipo-DESMONTAGEM';
  if (t === 'OPERACAO' || t === 'OPERAÇÃO') return 'tipo-OPERACAO';
  if (!tipo || tipo === '') return 'tipo-OPERACAO';
  return 'tipo-CUSTOM';
}
function escHtml(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ── Render ───────────────────────────────────────────────────────────────────
function render() {
  updateWeekLabel();
  atualizarFiltroMembros();
  const days = getWeekData();
  const grid = document.getElementById('daysGrid');
  if (days.length > 0) {
  }

  if (days.length === 0) {
    grid.innerHTML = '<div class="empty-state">Nenhum dia cadastrado nesta semana.<br><br>'
      + (editMode
          ? '<button class="btn-primary" onclick="newWeekTemplate()">📋 Criar template Seg–Dom</button>&nbsp;<button onclick="addDay()">+ Adicionar dia manualmente</button>'
          : '<span style="color:var(--muted)">Ative a edição para adicionar dias.</span>')
      + '</div>';
    aplicarBloqueioTabela();
    return;
  }

  grid.innerHTML = days.map(function(day, di) {
    const d = new Date(day.date + 'T12:00:00');
    const dayName = formatDay(d);
    const dateStr = d.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit' });

    if (!day.events) day.events = [];
    const visibleEvents = day.events.map(function(ev, idx) { return { ev: ev, idx: idx }; }).filter(function(item) { return eventMatches(item.ev); });
    const eventsHTML = day.events.length === 0
      ? '<div class="empty-state">Nenhum evento.' + (editMode ? ' Clique em <strong>+ Evento</strong> abaixo.' : '') + '</div>'
      : (visibleEvents.length === 0
        ? '<div class="empty-state">Nenhum evento corresponde aos filtros.</div>'
        : visibleEvents.map(function(item) { var ev = item.ev, ei = item.idx;
          const tc = getTipoClass(ev.tipo);
          if (!ev.equipe) ev.equipe = [];
          var temConflito = eventoTemConflito(di, ei);
          const equipeHTML = ev.equipe.map(function(m, mi) {
            var isPreset = MEMBROS_PRESET.indexOf(m) !== -1;
            var dataAttr = isPreset ? m : 'custom';
            return '<div class="team-tag" data-member="' + escHtml(dataAttr) + '">'
              + '<span>' + escHtml(m) + '</span>'
              + (editMode ? '<span class="rm" onclick="removeMember(' + di + ',' + ei + ',' + mi + ')">✕</span>' : '')
              + '</div>';
          }).join('');

          return '<div class="event-card ' + (temConflito ? 'conflict-alert' : '') + '" draggable="' + (editMode ? 'true' : 'false') + '"'
            + ' ondragstart="onDragStart(event,' + di + ',' + ei + ')"'
            + ' ondragend="onDragEnd(event)"'
            + ' ondragover="onDragOver(event,' + di + ',' + ei + ')"'
            + ' ondrop="onDrop(event,' + di + ',' + ei + ')">'
            + '<div class="tipo-faixa ' + tc + '">'
            +   '<div class="tipo-faixa-left">'
            +     (editMode ? '<span class="drag-handle edit-only" title="Arraste para reordenar">⠿</span>' : '')
            +     '<span>' + escHtml(TIPOS_LABEL[ev.tipo] || ev.tipo) + '</span>'
            +   '</div>'
            +   '<div class="tipo-faixa-right edit-only">'
            +     '<button class="btn-clone" onclick="cloneEvent(' + di + ',' + ei + ')" title="Clonar">⧉</button>'
            +     '<button class="btn-danger" onclick="removeEvent(' + di + ',' + ei + ')" title="Remover">✕</button>'
            +   '</div>'
            + '</div>'
            + '<div class="event-body">'
            + (editMode ? '<div class="move-menu edit-only"><label>Mover para</label><select onchange="moverEventoMenu(' + di + ',' + ei + ',this.value); this.selectedIndex=0;"><option value="">Dia...</option>' + days.map(function(d2, ddi) { var dd = new Date(d2.date + 'T12:00:00'); return '<option value="' + ddi + '"' + (ddi === di ? ' disabled' : '') + '>' + formatDay(dd).slice(0,3) + ' ' + dd.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}) + '</option>'; }).join('') + '</select></div>' : '')
            + '<div class="field-group"><label>Evento / Cliente</label>'
            +   '<input type="text" value="' + escHtml(ev.nome) + '"'
            +   ' onchange="updateField(' + di + ',' + ei + ',\'nome\',this.value)"></div>'
            + '<div class="field-group edit-only"><label>Tipo</label>'
            +   '<div class="tipo-combo-wrap edit-only">'
            +     '<input type="text" id="tipo_inp_' + di + '_' + ei + '"'
            +     ' value="' + escHtml(TIPOS_LABEL[ev.tipo] || ev.tipo) + '"'
            +     ' autocomplete="off"'
            +     ' onfocus="openTipoDropdown(this,' + di + ',' + ei + ')"'
            +     ' oninput="onTipoInput(this,' + di + ',' + ei + ')"'
            +     ' onblur="closeTipoDropdown(this)">'
            +     '<div class="tipo-combo-dropdown" id="tipo_dd_' + di + '_' + ei + '">'
            +       TIPOS.map(function(t) {
                      var lbl = TIPOS_LABEL[t] || t;
                      return '<div class="tipo-combo-option opt-' + t + '"'
                           + ' onmousedown="pickTipo(event,' + di + ',' + ei + ',\'' + t + '\')">'+lbl+'</div>';
                    }).join('')
            +     '</div>'
            +   '</div>'
            + '</div>'

            + '<div class="field-group"><label>Horário de saída</label>'
            +   '<input type="time" value="' + escHtml(ev.horario_saida) + '"'
            +   ' onchange="updateField(' + di + ',' + ei + ',\'horario_saida\',this.value)"></div>'
            + '<div class="field-group"><label>Horário no local</label>'
            +   '<input type="time" value="' + escHtml(ev.horario) + '"'
            +   ' onchange="updateField(' + di + ',' + ei + ',\'horario\',this.value)"></div>'
            + '<div class="field-group"><label>Endereço / Local</label>'
            +   '<input type="text" value="' + escHtml(ev.endereco) + '"'
            +   ' onchange="updateField(' + di + ',' + ei + ',\'endereco\',this.value)"></div>'
            + '<div class="field-group"><label>Observações</label>'
            +   '<textarea onchange="updateField(' + di + ',' + ei + ',\'observacoes\',this.value)">' + escHtml(ev.observacoes||'') + '</textarea></div>'
            + '<div class="veiculo-row">'
            +   '<div class="field-group"><label>Veículo 1</label>'
            +     '<input type="text" value="' + escHtml(ev.veiculo) + '"'
            +     ' list="veiculos-list" onchange="updateField(' + di + ',' + ei + ',\'veiculo\',this.value)"></div>'
            +   '<div class="field-group"><label>Veículo 2</label>'
            +     '<input type="text" value="' + escHtml(ev.veiculo2||'') + '"'
            +     ' list="veiculos-list" onchange="updateField(' + di + ',' + ei + ',\'veiculo2\',this.value)"></div>'
            + '</div>'
            + '<div class="field-group"><label>Equipe</label>'
            +   '<div class="team-tags">' + equipeHTML + '</div>'
            +   '<div class="add-member-row edit-only">'
            +     '<div class="add-member-input-row">'
            +       '<input type="text" id="inp_' + di + '_' + ei + '"'
            +       ' list="membros-list"'
            +       ' onkeydown="if(event.key===\'Enter\'){addMember(' + di + ',' + ei + ')}"'
            +       ' oninput="onMemberInput(this,' + di + ',' + ei + ')">'
            +       '<button onclick="addMember(' + di + ',' + ei + ')">+ Add</button>'
            +     '</div>'
            +   '</div></div>'
            + (temConflito ? '<div class="conflict-pill">⚠ conflito de equipe/horário</div>' : '')
            + '<div class="audit-line">Criado: ' + escHtml(formatAuditDate(ev.createdAt || ev.lastModified)) + '<br>Última edição: ' + escHtml(formatAuditDate(ev.updatedAt || ev.lastModified)) + '</div>'
            + '</div></div>';
        }).join(''));

    var oculto = isDiaOculto(day.date);
    return '<div class="day-card ' + (oculto ? 'collapsed' : '') + '" data-day-date="' + day.date + '">'
      + '<div class="day-header" onclick="toggleDiaOculto(\'' + day.date + '\')" title="Clique para ocultar ou mostrar este dia">'
      +   '<div class="day-badge">' + dayName + ' ' + dateStr + '</div>'
      +   '<input class="day-date-input edit-only" type="date" value="' + day.date + '"'
      +     ' onclick="event.stopPropagation()"'
      +     ' onchange="event.stopPropagation(); updateDayDate(' + di + ',this.value);render()">'
      +   '<div class="day-actions edit-only" onclick="event.stopPropagation()">'
      +     '<button class="btn-danger" onclick="removeDay(' + di + ')">✕ Dia</button>'
      +   '</div>'
      +   '<div class="day-collapse-icon" title="' + (oculto ? 'Mostrar dia' : 'Ocultar dia') + '">▾</div>'
      + '</div>'
      + '<div class="events-grid" ondragover="onDayDragOver(event,' + di + ')" ondragleave="onDayDragLeave(event)" ondrop="onDayDrop(event,' + di + ')">' + eventsHTML + '</div>'
      + '<div class="toolbar edit-only"><button onclick="addEvent(' + di + ')">+ Evento</button></div>'
      + '</div>';
  }).join('');
  var count = 0, total = 0;
  days.forEach(function(dia) { (dia.events || []).forEach(function(ev) { total++; if (eventMatches(ev)) count++; }); });
  var sr = document.getElementById('searchResults');
  if (sr) sr.textContent = (searchTerm || memberFilter) ? (count + ' de ' + total + ' evento(s) exibido(s)') : '';
  if (document.body.classList.contains('monthly-mode')) renderMes();
  aplicarBloqueioTabela();
}


// ── Análise de Dados ───────────────────────────────────────────────────────
function isoDate(d) {
  var y = d.getFullYear(), m = String(d.getMonth()+1).padStart(2,'0'), day = String(d.getDate()).padStart(2,'0');
  return y + '-' + m + '-' + day;
}
function normalizarTipoAnalise(tipo) {
  var t = String(tipo || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (t.indexOf('MONTAGEM') !== -1) return 'MONTAGEM';
  if (t.indexOf('DESMONTAGEM') !== -1) return 'DESMONTAGEM';
  if (t.indexOf('OPERACAO') !== -1 || t.indexOf('OPERA') !== -1) return 'OPERACAO';
  return 'OUTROS';
}

// ── Visão mensal ───────────────────────────────────────────────────────────
function abrirMes() {
  flushPendingInputs();
  document.body.classList.remove('analytics-mode');
  var ap = document.getElementById('analisePage'); if (ap) ap.classList.remove('open');
  document.body.classList.add('monthly-mode');
  var page = document.getElementById('monthlyPage'); if (page) page.classList.add('open');
  currentMonthRef = new Date(currentWeekStart.getFullYear(), currentWeekStart.getMonth(), 1, 12, 0, 0);
  renderMes();
}
function fecharMes() {
  document.body.classList.remove('monthly-mode');
  var page = document.getElementById('monthlyPage'); if (page) page.classList.remove('open');
}
function changeMonth(dir) {
  currentMonthRef = new Date(currentMonthRef.getFullYear(), currentMonthRef.getMonth() + dir, 1, 12, 0, 0);
  renderMes();
}
function getEventosDoDia(dateKey) {
  var wk = weekKey(getMonday(new Date(dateKey + 'T12:00:00')));
  var dias = data[wk] || [];
  var dia = dias.find(function(d) { return d.date === dateKey; });
  return dia && Array.isArray(dia.events) ? dia.events : [];
}
function renderMes() {
  var grid = document.getElementById('monthlyGrid');
  if (!grid) return;
  var label = document.getElementById('monthlyLabel');
  var subtitle = document.getElementById('monthlySubtitle');
  var y = currentMonthRef.getFullYear();
  var m = currentMonthRef.getMonth();
  var first = new Date(y, m, 1, 12, 0, 0);
  var start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  var monthName = first.toLocaleDateString('pt-BR', { month:'long', year:'numeric' });
  if (label) label.textContent = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  var totalMes = 0;
  var html = '';
  var hoje = isoDate(new Date());
  for (var i = 0; i < 42; i++) {
    var d = new Date(start);
    d.setDate(start.getDate() + i);
    var key = isoDate(d);
    var eventos = getEventosDoDia(key);
    if (d.getMonth() === m) totalMes += eventos.length;
    var classes = ['monthly-day'];
    if (d.getMonth() !== m) classes.push('outside');
    if (key === hoje) classes.push('today');
    var mini = eventos.slice(0, 4).map(function(ev) {
      return '<div class="monthly-mini-event ' + getTipoClass(ev.tipo) + '" title="' + escHtml(ev.nome || '') + '">' + escHtml((ev.horario ? ev.horario + ' · ' : '') + (ev.nome || '(sem cliente)')) + '</div>';
    }).join('');
    if (eventos.length > 4) mini += '<div class="monthly-more">+' + (eventos.length - 4) + ' evento(s)</div>';
    html += '<div class="' + classes.join(' ') + '" onclick="irParaDiaMensal(\'' + key + '\')">'
      + '<div class="monthly-day-number"><span>' + d.getDate() + '</span><span class="monthly-event-count">' + eventos.length + '</span></div>'
      + mini
      + '</div>';
  }
  grid.innerHTML = html;
  if (subtitle) subtitle.textContent = totalMes + ' evento(s) neste mês. Clique em um dia para abrir a semana correspondente.';
}
function irParaDiaMensal(dateKey) {
  flushPendingInputs();
  currentWeekStart = getMonday(new Date(dateKey + 'T12:00:00'));
  fecharMes();
  render();
  setTimeout(function() {
    var el = document.querySelector('[data-day-date="' + dateKey + '"]');
    if (el) el.scrollIntoView({ behavior:'smooth', block:'start' });
  }, 80);
}

// ── Backup automático local ────────────────────────────────────────────────
const AUTO_BACKUP_KEY = 'escala_auto_backups_v1';
const AUTO_BACKUP_INTERVAL_MS = 3 * 60 * 1000;
const AUTO_BACKUP_MAX = 40;
let lastAutoBackupSignature = '';
function getAutoBackups() {
  try { var arr = JSON.parse(localStorage.getItem(AUTO_BACKUP_KEY) || '[]'); return Array.isArray(arr) ? arr : []; }
  catch(e) { return []; }
}
function setAutoBackups(arr) { localStorage.setItem(AUTO_BACKUP_KEY, JSON.stringify(arr.slice(0, AUTO_BACKUP_MAX))); }
function criarBackupAutomatico(manual) {
  try {
    flushPendingInputs();
    var payload = JSON.stringify(data || {});
    if (!manual && (!payload || payload === '{}' || payload === lastAutoBackupSignature)) return false;
    var agora = new Date();
    var item = { id:'autobkp_' + agora.getTime(), createdAt:agora.toISOString(), label:agora.toLocaleString('pt-BR'), week:weekKey(currentWeekStart), data:JSON.parse(payload) };
    var backups = getAutoBackups();
    backups.unshift(item);
    setAutoBackups(backups);
    lastAutoBackupSignature = payload;
    atualizarStatusAutoBackup(item);
    if (manual) { renderListaBackupsAutomaticos(); alert('Backup automático criado: ' + item.label); }
    return true;
  } catch(e) { console.error('Erro no backup automático:', e); return false; }
}
function atualizarStatusAutoBackup(item) {
  var el = document.getElementById('syncTexto');
  if (el && item) el.textContent = 'Último backup local: ' + item.label;
}
function iniciarBackupAutomatico() {
  var backups = getAutoBackups();
  if (backups[0]) { lastAutoBackupSignature = JSON.stringify(backups[0].data || {}); atualizarStatusAutoBackup(backups[0]); }
  setInterval(function() { criarBackupAutomatico(false); }, AUTO_BACKUP_INTERVAL_MS);
}
function abrirBackupsAutomaticos() {
  renderListaBackupsAutomaticos();
  var modal = document.getElementById('modalAutoBackups'); if (modal) modal.classList.add('open');
}
function fecharBackupsAutomaticos() {
  var modal = document.getElementById('modalAutoBackups'); if (modal) modal.classList.remove('open');
}
function renderListaBackupsAutomaticos() {
  var box = document.getElementById('autoBackupList');
  if (!box) return;
  var backups = getAutoBackups();
  if (!backups.length) { box.innerHTML = '<div class="analise-empty">Nenhum backup automático salvo ainda.</div>'; return; }
  box.innerHTML = backups.map(function(b, idx) {
    var semanas = Object.keys(b.data || {}).length;
    return '<div class="backup-row">'
      + '<div class="backup-meta"><strong>' + escHtml(b.label || b.createdAt) + '</strong><small>' + semanas + ' semana(s) no backup · referência ' + escHtml(b.week || '—') + '</small></div>'
      + '<div class="backup-actions"><button onclick="baixarBackupAutomatico(' + idx + ')">Baixar</button><button class="btn-warning" onclick="restaurarBackupAutomatico(' + idx + ')">Restaurar</button></div></div>';
  }).join('');
}
function baixarBackupAutomatico(idx) {
  var b = getAutoBackups()[idx]; if (!b) return;
  var blob = new Blob([JSON.stringify(b.data || {}, null, 2)], { type:'application/json;charset=utf-8' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = 'backup_auto_escala_' + String(b.createdAt || new Date().toISOString()).replace(/[:.]/g, '-').slice(0,19) + '.json';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
function restaurarBackupAutomatico(idx) {
  if (!editMode) { alert('Ative a edição antes de restaurar um backup.'); return; }
  var b = getAutoBackups()[idx]; if (!b) return;
  if (!confirm('Restaurar o backup de ' + (b.label || b.createdAt) + '? Os dados atuais serão substituídos.')) return;
  pushHistory('restaurar backup automático');
  data = JSON.parse(JSON.stringify(b.data || {}));
  localStorage.setItem('escala_data', JSON.stringify(data));
  fecharBackupsAutomaticos();
  render();
  alert('Backup restaurado.');
}

function abrirAnalise() {
  document.body.classList.remove('monthly-mode');
  var mp = document.getElementById('monthlyPage'); if (mp) mp.classList.remove('open');
  document.body.classList.add('analytics-mode');
  document.getElementById('analisePage').classList.add('open');
  var ref = document.getElementById('analiseDataRef');
  if (ref && !ref.value) ref.value = isoDate(new Date(currentWeekStart.getTime() + 3 * 86400000));
  onAnalisePeriodoChange();
}
function fecharAnalise() {
  document.body.classList.remove('analytics-mode');
  document.getElementById('analisePage').classList.remove('open');
}
function onAnalisePeriodoChange() {
  var p = document.getElementById('analisePeriodo').value;
  var personalizado = p === 'personalizado';
  var tudo = p === 'tudo';
  document.getElementById('analiseRefWrap').style.display = (personalizado || tudo) ? 'none' : '';
  document.getElementById('analiseInicioWrap').style.display = personalizado ? '' : 'none';
  document.getElementById('analiseFimWrap').style.display = personalizado ? '' : 'none';
  var hoje = isoDate(new Date());
  if (!document.getElementById('analiseDataRef').value) document.getElementById('analiseDataRef').value = hoje;
  if (!document.getElementById('analiseInicio').value) document.getElementById('analiseInicio').value = hoje;
  if (!document.getElementById('analiseFim').value) document.getElementById('analiseFim').value = hoje;
  renderAnalise();
}
function obterIntervaloAnalise() {
  var tipo = document.getElementById('analisePeriodo').value;
  if (tipo === 'tudo') return { inicio: null, fim: null, label: 'Todo o histórico salvo no app' };
  if (tipo === 'personalizado') {
    var ini = document.getElementById('analiseInicio').value;
    var fim = document.getElementById('analiseFim').value;
    if (ini && fim && ini > fim) { var tmp = ini; ini = fim; fim = tmp; }
    return { inicio: ini || null, fim: fim || null, label: 'Período personalizado: ' + (ini || 'início') + ' até ' + (fim || 'fim') };
  }
  var refStr = document.getElementById('analiseDataRef').value || isoDate(new Date());
  var ref = new Date(refStr + 'T12:00:00');
  var ini, fim;
  if (tipo === 'dia') {
    ini = new Date(ref); fim = new Date(ref);
  } else if (tipo === 'semana') {
    ini = getMonday(ref); fim = new Date(ini); fim.setDate(ini.getDate() + 6);
  } else if (tipo === 'mes') {
    ini = new Date(ref.getFullYear(), ref.getMonth(), 1, 12, 0, 0); fim = new Date(ref.getFullYear(), ref.getMonth() + 1, 0, 12, 0, 0);
  } else if (tipo === 'ano') {
    ini = new Date(ref.getFullYear(), 0, 1, 12, 0, 0); fim = new Date(ref.getFullYear(), 11, 31, 12, 0, 0);
  }
  return { inicio: isoDate(ini), fim: isoDate(fim), label: 'Período analisado: ' + formatDate(ini) + ' a ' + formatDate(fim) };
}
function coletarEventosAnalise(intervalo) {
  var eventos = [];
  Object.keys(data || {}).forEach(function(semana) {
    (data[semana] || []).forEach(function(dia) {
      if (!dia || !dia.date) return;
      if (intervalo.inicio && dia.date < intervalo.inicio) return;
      if (intervalo.fim && dia.date > intervalo.fim) return;
      (dia.events || []).forEach(function(ev) {
        eventos.push({ dia: dia.date, ev: ev });
      });
    });
  });
  return eventos;
}
function renderTabelaAnalise(rows, cols, vazio) {
  if (!rows.length) return '<div class="analise-empty">' + vazio + '</div>';
  var th = cols.map(function(c){ return '<th class="' + (c.num ? 'num' : '') + '">' + escHtml(c.label) + '</th>'; }).join('');
  var body = rows.map(function(r) {
    return '<tr>' + cols.map(function(c) {
      var val = typeof c.value === 'function' ? c.value(r) : r[c.key];
      return '<td class="' + (c.num ? 'num' : '') + '">' + val + '</td>';
    }).join('') + '</tr>';
  }).join('');
  return '<table class="analise-table"><thead><tr>' + th + '</tr></thead><tbody>' + body + '</tbody></table>';
}
function barraAnalise(valor, max) {
  var pct = max ? Math.round((valor / max) * 100) : 0;
  return '<div class="bar-bg"><div class="bar-fill" style="width:' + pct + '%"></div></div>';
}
function renderAnalise() {
  var intervalo = obterIntervaloAnalise();
  var eventos = coletarEventosAnalise(intervalo);
  var totais = { MONTAGEM:0, OPERACAO:0, DESMONTAGEM:0, OUTROS:0 };
  var membros = {};
  var clientes = {};
  var veiculos = {};
  var diasMov = {};

  eventos.forEach(function(item) {
    var ev = item.ev || {};
    var tipo = normalizarTipoAnalise(ev.tipo);
    totais[tipo] = (totais[tipo] || 0) + 1;
    if (!diasMov[item.dia]) diasMov[item.dia] = { nome:item.dia, total:0 }; diasMov[item.dia].total++;
    [ev.veiculo, ev.veiculo2].forEach(function(v) { v = String(v || '').trim(); if (!v) return; if (!veiculos[v]) veiculos[v] = { nome:v, total:0 }; veiculos[v].total++; });
    if (tipo === 'OPERACAO') {
      (ev.equipe || []).forEach(function(m) {
        m = String(m || '').trim();
        if (!m) return;
        if (!membros[m]) membros[m] = { nome:m, operacoes:0 };
        membros[m].operacoes++;
      });
      var cliente = String(ev.nome || '').trim() || '(sem cliente)';
      if (!clientes[cliente]) clientes[cliente] = { nome:cliente, operacoes:0 };
      clientes[cliente].operacoes++;
    }
  });

  var totalGeral = totais.MONTAGEM + totais.OPERACAO + totais.DESMONTAGEM + totais.OUTROS;
  document.getElementById('analisePeriodoLabel').textContent = intervalo.label + ' • ' + eventos.length + ' evento(s) encontrado(s).';
  var liderCliente = Object.keys(clientes).map(function(k){ return clientes[k]; }).sort(function(a,b){ return b.operacoes - a.operacoes; })[0];
  var liderMembro = Object.keys(membros).map(function(k){ return membros[k]; }).sort(function(a,b){ return b.operacoes - a.operacoes; })[0];
  var liderVeiculo = Object.keys(veiculos).map(function(k){ return veiculos[k]; }).sort(function(a,b){ return b.total - a.total; })[0];
  document.getElementById('analiseKpis').innerHTML =
    '<div class="kpi-card"><div class="kpi-label">Total geral</div><div class="kpi-value">' + totalGeral + '</div></div>' +
    '<div class="kpi-card mont"><div class="kpi-label">Montagens</div><div class="kpi-value">' + totais.MONTAGEM + '</div></div>' +
    '<div class="kpi-card oper"><div class="kpi-label">Operações</div><div class="kpi-value">' + totais.OPERACAO + '</div></div>' +
    '<div class="kpi-card desm"><div class="kpi-label">Desmontagens</div><div class="kpi-value">' + totais.DESMONTAGEM + '</div></div>' +
    '<div class="kpi-card leader"><div class="kpi-label">Cliente líder</div><div class="kpi-value">' + escHtml(liderCliente ? liderCliente.nome + ' (' + liderCliente.operacoes + ')' : '—') + '</div></div>' +
    '<div class="kpi-card leader"><div class="kpi-label">Equipe líder</div><div class="kpi-value">' + escHtml(liderMembro ? liderMembro.nome + ' (' + liderMembro.operacoes + ')' : '—') + '</div></div>' +
    '<div class="kpi-card leader"><div class="kpi-label">Veículo líder</div><div class="kpi-value">' + escHtml(liderVeiculo ? liderVeiculo.nome + ' (' + liderVeiculo.total + ')' : '—') + '</div></div>' +
    (totais.OUTROS ? '<div class="kpi-card"><div class="kpi-label">Outros tipos</div><div class="kpi-value">' + totais.OUTROS + '</div></div>' : '');

  var membrosRows = Object.keys(membros).map(function(k){ return membros[k]; }).sort(function(a,b){ return b.operacoes - a.operacoes || a.nome.localeCompare(b.nome); });
  var maxMembro = membrosRows.length ? membrosRows[0].operacoes : 0;
  document.getElementById('analiseMembros').innerHTML = renderTabelaAnalise(membrosRows, [
    { label:'#', value:function(r){ return '<span class="rank-badge">' + (membrosRows.indexOf(r)+1) + '</span>'; } },
    { label:'Membro', value:function(r){ return escHtml(r.nome); } },
    { label:'Operações', num:true, value:function(r){ return r.operacoes; } },
    { label:'Volume', value:function(r){ return barraAnalise(r.operacoes, maxMembro); } }
  ], 'Nenhuma operação com equipe encontrada neste período.');

  var clientesRows = Object.keys(clientes).map(function(k){ return clientes[k]; }).sort(function(a,b){ return b.operacoes - a.operacoes || a.nome.localeCompare(b.nome); });
  var maxCliente = clientesRows.length ? clientesRows[0].operacoes : 0;
  document.getElementById('analiseClientes').innerHTML = renderTabelaAnalise(clientesRows, [
    { label:'#', value:function(r){ return '<span class="rank-badge">' + (clientesRows.indexOf(r)+1) + '</span>'; } },
    { label:'Cliente', value:function(r){ return escHtml(r.nome); } },
    { label:'Operações', num:true, value:function(r){ return r.operacoes; } },
    { label:'Volume', value:function(r){ return barraAnalise(r.operacoes, maxCliente); } }
  ], 'Nenhuma operação por cliente encontrada neste período.');

  var veiculosRows = Object.keys(veiculos).map(function(k){ return veiculos[k]; }).sort(function(a,b){ return b.total - a.total || a.nome.localeCompare(b.nome); });
  var maxVeiculo = veiculosRows.length ? veiculosRows[0].total : 0;
  document.getElementById('analiseVeiculos').innerHTML = renderTabelaAnalise(veiculosRows, [
    { label:'#', value:function(r){ return '<span class="rank-badge">' + (veiculosRows.indexOf(r)+1) + '</span>'; } },
    { label:'Veículo', value:function(r){ return escHtml(r.nome); } },
    { label:'Eventos', num:true, value:function(r){ return r.total; } },
    { label:'Volume', value:function(r){ return barraAnalise(r.total, maxVeiculo); } }
  ], 'Nenhum veículo encontrado neste período.');

  var diasRows = Object.keys(diasMov).map(function(k){ return diasMov[k]; }).sort(function(a,b){ return b.total - a.total || a.nome.localeCompare(b.nome); });
  var maxDia = diasRows.length ? diasRows[0].total : 0;
  document.getElementById('analiseDias').innerHTML = renderTabelaAnalise(diasRows, [
    { label:'Dia', value:function(r){ var d = new Date(r.nome + 'T12:00:00'); return escHtml(formatDay(d) + ' ' + d.toLocaleDateString('pt-BR')); } },
    { label:'Eventos', num:true, value:function(r){ return r.total; } },
    { label:'Volume', value:function(r){ return barraAnalise(r.total, maxDia); } }
  ], 'Nenhum evento encontrado neste período.');

}


atualizarDatalists();

// Inicia sempre bloqueado
setEditMode(false);
iniciarBackupAutomatico();
// Restaura tema salvo
(function() {
  if (localStorage.getItem("escala_tema") === "light") {
    document.body.classList.add("light-mode");
    var btn = document.getElementById("btnTheme");
    if (btn) btn.textContent = "🌑 Modo escuro";
  }
})();
// NÃO chama render() aqui — Firebase vai chamar render() com os dados reais

function exportarExcel() {
  var btn = document.getElementById('btnExcel');
  btn.disabled = true;
  btn.textContent = '⏳ Gerando...';

  var semanas = Object.keys(data).sort();
  if (semanas.length === 0) {
    alert('Nenhum dado para exportar.');
    btn.disabled = false; btn.textContent = '📊 Baixar Excel'; return;
  }

  var wb = new ExcelJS.Workbook();
  wb.creator = 'Escala Semanal';
  wb.created = new Date();

  // ── helpers ─────────────────────────────────────────────────────────
  var BORDER_MED = { style: 'medium' };
  var BORDER_THN = { style: 'thin' };
  var FILL_DATE  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };  // amarelo
  var FILL_MONT  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFD966' } };  // dourado claro
  var FILL_OPER  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBDD7EE' } };  // azul claro
  var FILL_DESM  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EFDA' } };  // verde claro
  var FILL_CUST  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCE4D6' } };  // laranja claro
  var CENTER = { horizontal: 'center', vertical: 'middle', wrapText: true };
  var LEFT   = { horizontal: 'left',   vertical: 'middle', wrapText: true };

  function borderBox(top, right, bot, left) {
    return { top: top||{}, right: right||{}, bottom: bot||{}, left: left||{} };
  }
  function tipoLabel(tipo) {
    if (!tipo) return '';
    var t = tipo.toUpperCase().replace(/Ã/g,'A').replace(/Ç/g,'C');
    if (t === 'OPERACAO') return 'OPERAÇÃO';
    return tipo.toUpperCase();
  }
  function tipoFill(tipo) {
    var t = (tipo||'').toUpperCase().replace(/Ã/g,'A').replace(/Ç/g,'C');
    if (t === 'MONTAGEM')    return FILL_MONT;
    if (t === 'DESMONTAGEM') return FILL_DESM;
    if (t === 'OPERACAO' || t === 'OPERAÇÃO') return FILL_OPER;
    if (t) return FILL_CUST;
    return null;
  }
  function applyDaySheet(ws, dias, semKey) {
    // Coluna base = B (2). Cada evento ocupa 1 coluna. Max 7 eventos por dia.
    // Estrutura por dia: linha data (merged), linha nome evento, linha tipo+horario, linha veiculo, linhas equipe
    ws.properties.defaultRowHeight = 18;

    // Definir larguras fixas (col A vazia, cols B..H eventos)
    ws.getColumn(1).width = 3;
    for (var c = 2; c <= 9; c++) ws.getColumn(c).width = 22;
    ws.getColumn(2).width = 26; // primeira coluna de dados ligeiramente maior

    var row = 1;

    dias.forEach(function(dia) {
      if (!dia.events || dia.events.length === 0) return;

      // ── Data header (linha merged B..H) ──────────────────────────
      var d = new Date(dia.date + 'T12:00:00');
      var diasSem = ['DOMINGO','SEGUNDA','TERÇA','QUARTA','QUINTA','SEXTA','SÁBADO'];
      var meses   = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
      var dLabel  = d.getDate() + '/' + ('0'+(d.getMonth()+1)).slice(-2) + ' ' + diasSem[d.getDay()];
      var dateRow = ws.getRow(row);
      var dc = dateRow.getCell(2);
      dc.value = dLabel;
      dc.fill  = FILL_DATE;
      dc.font  = { bold: true, size: 13, name: 'Arial' };
      dc.alignment = CENTER;
      dc.border = borderBox(BORDER_MED, BORDER_MED, BORDER_MED, BORDER_MED);
      ws.mergeCells(row, 2, row, Math.min(dia.events.length + 1, 8));
      dateRow.height = 22;
      row++;

      // ── Linha: nome do evento ────────────────────────────────────
      var nomeRow = ws.getRow(row);
      dia.events.forEach(function(ev, i) {
        var col = i + 2;
        if (col > 8) return;
        var c = nomeRow.getCell(col);
        c.value = (ev.nome || '').toUpperCase();
        c.font  = { bold: true, size: 10, name: 'Arial' };
        c.alignment = CENTER;
        c.border = borderBox(null, BORDER_MED, BORDER_THN, BORDER_MED);
      });
      nomeRow.height = 20;
      row++;

      // ── Linha: TIPO + horário ────────────────────────────────────
      // ── Linha: TIPO ─────────────────────────────────────────────
      var tipoRow = ws.getRow(row);
      dia.events.forEach(function(ev, i) {
        var col = i + 2;
        if (col > 8) return;
        var c = tipoRow.getCell(col);
        c.value = tipoLabel(ev.tipo) || '';
        var tf = tipoFill(ev.tipo);
        if (tf) c.fill = tf;
        c.font  = { bold: true, size: 10, name: 'Arial' };
        c.alignment = CENTER;
        c.border = borderBox(BORDER_THN, BORDER_MED, BORDER_THN, BORDER_MED);
      });
      tipoRow.height = 18;
      row++;

      // ── Linha: horário de saída ──────────────────────────────────
      var saidaRow = ws.getRow(row);
      dia.events.forEach(function(ev, i) {
        var col = i + 2;
        if (col > 8) return;
        var c = saidaRow.getCell(col);
        c.value = ev.horario_saida ? 'SAÍDA: ' + ev.horario_saida : '';
        c.font  = { size: 10, name: 'Arial' };
        c.alignment = CENTER;
        c.border = borderBox(BORDER_THN, BORDER_MED, BORDER_THN, BORDER_MED);
      });
      saidaRow.height = 17;
      row++;

      // ── Linha: horário no local ──────────────────────────────────
      var localRow = ws.getRow(row);
      dia.events.forEach(function(ev, i) {
        var col = i + 2;
        if (col > 8) return;
        var c = localRow.getCell(col);
        c.value = ev.horario ? 'LOCAL: ' + ev.horario : '';
        c.font  = { size: 10, name: 'Arial' };
        c.alignment = CENTER;
        c.border = borderBox(BORDER_THN, BORDER_MED, BORDER_THN, BORDER_MED);
      });
      localRow.height = 17;
      row++;

      // ── Linha: veículo ───────────────────────────────────────────
      var vRow = ws.getRow(row);
      dia.events.forEach(function(ev, i) {
        var col = i + 2;
        if (col > 8) return;
        var c = vRow.getCell(col);
        var veic = [ev.veiculo, ev.veiculo2].filter(Boolean).join(' / ');
        c.value = veic || '';
        c.font  = { italic: true, size: 10, name: 'Arial', color: { argb: 'FF555555' } };
        c.alignment = CENTER;
        c.border = borderBox(BORDER_THN, BORDER_MED, BORDER_MED, BORDER_MED);
      });
      vRow.height = 18;
      row++;

      // ── Linhas: equipe ───────────────────────────────────────────
      var maxMembros = 0;
      dia.events.forEach(function(ev) {
        if ((ev.equipe||[]).length > maxMembros) maxMembros = ev.equipe.length;
      });
      if (maxMembros === 0) maxMembros = 1;

      for (var mi = 0; mi < maxMembros; mi++) {
        var mRow = ws.getRow(row);
        var isLast = (mi === maxMembros - 1);
        dia.events.forEach(function(ev, i) {
          var col = i + 2;
          if (col > 8) return;
          var c = mRow.getCell(col);
          c.value = (ev.equipe && ev.equipe[mi]) ? ev.equipe[mi] : '';
          c.font  = { size: 10, name: 'Arial' };
          c.alignment = CENTER;
          c.border = borderBox(BORDER_THN, BORDER_MED, isLast ? BORDER_MED : BORDER_THN, BORDER_MED);
        });
        mRow.height = 17;
        row++;
      }

      // Espaçamento entre dias
      row++;
    });
  }

  // ── Aba por semana ────────────────────────────────────────────────
  semanas.forEach(function(semKey) {
    var dias = data[semKey] || [];
    if (!dias.length) return;
    var wsName = semKey.replace(/\//g,'-').slice(0,31);
    var ws = wb.addWorksheet(wsName);
    applyDaySheet(ws, dias, semKey);
  });

  // ── Aba resumo tabular (para referência) ──────────────────────────
  var wsRes = wb.addWorksheet('Resumo');
  wsRes.properties.defaultRowHeight = 16;
  [3,4,16,28,14,14,14,32,14,14,40].forEach(function(w,i){ wsRes.getColumn(i+1).width = w; });
  var hRow = wsRes.getRow(1);
  ['SEMANA','DIA','DATA','EVENTO','TIPO','SAÍDA','HORÁRIO','ENDEREÇO','VEÍCULO 1','VEÍCULO 2','EQUIPE'].forEach(function(h,i){
    var c = hRow.getCell(i+1);
    c.value = h;
    c.font = { bold: true, size: 10, name: 'Arial', color: { argb: 'FFFFFFFF' } };
    c.fill = { type:'pattern', pattern:'solid', fgColor:{ argb:'FF203864' } };
    c.alignment = { horizontal:'center', vertical:'middle' };
    c.border = borderBox(BORDER_MED, BORDER_MED, BORDER_MED, BORDER_MED);
  });
  hRow.height = 20;
  var resRow = 2;
  semanas.forEach(function(semKey) {
    var dias = data[semKey] || [];
    dias.forEach(function(dia) {
      var dataFmt = '';
      try { dataFmt = new Date(dia.date+'T12:00:00').toLocaleDateString('pt-BR'); } catch(e){ dataFmt=dia.date; }
      var diaNome = '';
      try { diaNome = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'][new Date(dia.date+'T12:00:00').getDay()]; } catch(e){}
      (dia.events||[]).forEach(function(ev) {
        var r = wsRes.getRow(resRow++);
        var vals = [semKey, diaNome, dataFmt, ev.nome||'', tipoLabel(ev.tipo), ev.horario_saida||'', ev.horario||'', ev.endereco||'', ev.veiculo||'', ev.veiculo2||'', (ev.equipe||[]).join(', ')];
        vals.forEach(function(v,i){
          var c = r.getCell(i+1);
          c.value = v;
          c.font = { size:10, name:'Arial' };
          c.alignment = { vertical:'middle', wrapText: i===7||i===10 };
          c.border = borderBox(BORDER_THN, BORDER_THN, BORDER_THN, BORDER_THN);
          if (i===4 && ev.tipo) { var tf = tipoFill(ev.tipo); if(tf) c.fill = tf; }
        });
        r.height = 16;
      });
    });
  });

  // ── Download ─────────────────────────────────────────────────────
  wb.xlsx.writeBuffer().then(function(buf) {
    var blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = 'escala_' + new Date().toISOString().slice(0,10) + '.xlsx';
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
    btn.disabled = false; btn.textContent = '✅ Excel baixado!';
    setTimeout(function(){ btn.textContent = '📊 Baixar Excel'; }, 2500);
  }).catch(function(err) {
    alert('Erro ao gerar Excel: ' + err.message);
    btn.disabled = false; btn.textContent = '📊 Baixar Excel';
  });
}

function setSyncStatus(estado, texto) {
  var dot  = document.getElementById('syncDot');
  var txt  = document.getElementById('syncTexto');
  if (!dot || !txt) return;
  dot.className = 'sync-dot ' + estado;
  txt.textContent = texto;
}

function salvarNaNuvem() {
  if (!editMode) return;
  if (!db || !db.salvar) {
    setSyncStatus('err', 'Firebase não conectado');
    return;
  }
  var btn = document.getElementById('btnNuvem');
  btn.disabled = true;
  btn.textContent = '⏳ Salvando...';
  setSyncStatus('loading', 'Enviando para o Firebase...');
  db.salvar(data).then(function() {
    btn.disabled = false;
    btn.textContent = '☁️ Salvar na nuvem';
    setSyncStatus('ok', 'Sincronizado ✓ ' + new Date().toLocaleTimeString('pt-BR'));
  }).catch(function(err) {
    btn.disabled = false;
    btn.textContent = '☁️ Salvar na nuvem';
    setSyncStatus('err', 'Erro: ' + err.message);
  });
}
