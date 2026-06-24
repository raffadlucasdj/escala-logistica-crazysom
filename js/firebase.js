import { initializeApp } from 'https://www.gstatic.com/firebasejs/9.22.0/firebase-app.js';
  import { getDatabase, ref, set, onValue } from 'https://www.gstatic.com/firebasejs/9.22.0/firebase-database.js';

  const firebaseConfig = {
    apiKey: "AIzaSyD4RYsEFcOIzX_6WwjJGUUyRvdMrkrJyLY",
    authDomain: "escala-crazysom.firebaseapp.com",
    databaseURL: "https://escala-crazysom-default-rtdb.firebaseio.com",
    projectId: "escala-crazysom",
    storageBucket: "escala-crazysom.firebasestorage.app",
    messagingSenderId: "790935394872",
    appId: "1:790935394872:web:b86d69433e72ee910b64cd"
  };

  const app = initializeApp(firebaseConfig);
  const database = getDatabase(app);

  // Expõe db globalmente para que saveData() possa usar
  db = {
    salvar: function(dados) {
      return set(ref(database, 'escala_dados'), dados);
    }
  };

  // Status: Firebase conectado
  setSyncStatus('ok', 'Firebase conectado ✓');

  // Escuta mudanças em tempo real
  var primeiroCarregamento = true;
  onValue(ref(database, 'escala_dados'), function(snapshot) {
    const dadosFirebase = snapshot.val();
    // Só bloqueia re-render se não for o primeiro carregamento
    var active = document.activeElement;
    var userIsTyping = !primeiroCarregamento && active && (active.tagName === 'INPUT' || active.tagName === 'SELECT' || active.tagName === 'TEXTAREA') && active.type !== 'date';
    if (dadosFirebase) {
      data = dadosFirebase;
      localStorage.setItem('escala_data', JSON.stringify(data));
    } else {
      loadData();
    }

    if (primeiroCarregamento) {
      primeiroCarregamento = false;
      var chaveAtual = weekKey(currentWeekStart);
      var semanaAtualTemDados = data[chaveAtual] && data[chaveAtual].length > 0 &&
        data[chaveAtual].some(function(d) { return d.events && d.events.length > 0; });
      if (!semanaAtualTemDados) {
        var semanasComEventos = Object.keys(data).filter(function(k) {
          return Array.isArray(data[k]) && data[k].some(function(d) { return d.events && d.events.length > 0; });
        }).sort();
        if (semanasComEventos.length > 0) {
          var hoje = weekKey(getMonday(new Date()));
          var hojeTs = new Date(hoje + 'T12:00:00').getTime();
          var melhor = semanasComEventos.reduce(function(prev, cur) {
            var curDist = Math.abs(new Date(cur + 'T12:00:00').getTime() - hojeTs);
            var prevDist = Math.abs(new Date(prev + 'T12:00:00').getTime() - hojeTs);
            return curDist < prevDist ? cur : prev;
          });
          currentWeekStart = getMonday(new Date(melhor + 'T12:00:00'));
        }
      }
    }



    if (!userIsTyping) { render(); }
    setSyncStatus('ok', 'Dados carregados ' + new Date().toLocaleTimeString('pt-BR'));
  }, function(error) {
    setSyncStatus('err', 'Erro Firebase: ' + error.message);
  });
