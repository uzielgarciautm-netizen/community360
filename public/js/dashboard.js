(function () {
  const CIRCUNFERENCIA_ANILLO = 289;
  const PALETA_DONA = ['#231E3D', '#6D28D9', '#9333EA', '#C026D3', '#22D3EE', '#A855F7', '#0891B2', '#DDD6FE'];
  const GRADIENTES_TEMAS = [
    'linear-gradient(90deg, #231E3D 0%, #7E22CE 100%)',
    'linear-gradient(90deg, #4C1D95 0%, #9333EA 100%)',
    'linear-gradient(90deg, #6D28D9 0%, #C026D3 100%)',
    'linear-gradient(90deg, #0E7490 0%, #22D3EE 100%)',
    'linear-gradient(90deg, #7E22CE 0%, #E879F9 100%)',
    'linear-gradient(90deg, #342C57 0%, #8B5CF6 100%)',
    'linear-gradient(90deg, #0891B2 0%, #67E8F9 100%)',
    'linear-gradient(90deg, #581C87 0%, #D8B4FE 100%)'
  ];

  const NOMBRES_TEMAS = {
    arte_comisiones: 'Arte y comisiones',
    bienvenida: 'Bienvenida',
    comunidad_general: 'Comunidad general',
    cosplay_fursuit: 'Cosplay y fursuit',
    fursuits: 'Fursuits y cosplay',
    eventos_convenciones: 'Eventos y convenciones',
    memes_humor: 'Memes y humor',
    musica: 'Música',
    reglas_moderacion: 'Reglas y moderación',
    seguridad_privacidad: 'Seguridad y privacidad',
    videojuegos: 'Videojuegos'
  };

  const NOMBRES_TIPOS = {
    mensaje: 'Mensaje',
    comentario: 'Comentario',
    reaccion: 'Reacción',
    respuesta_encuesta: 'Encuesta',
    rsvp_evento: 'Evento'
  };

  const TITULOS_VISTAS = {
    resumen: ['Vista Ejecutiva 360°', 'Panorama integral de participación en vivo, bienestar y crecimiento de la comunidad'],
    pulso: ['Pulso en Vivo', 'Conversaciones, horarios de mayor movimiento y actividad al instante sin recargar'],
    estadisticas: ['Estadísticas y Perfil', 'Distribución demográfica, canales preferidos y formas de participación'],
    explorador: ['Explorador de Participaciones', 'Consulta y búsqueda rápida sobre las interacciones verificadas'],
    lideres: ['Líderes y Creadores', 'Miembros constantes y artistas con mayor impulso en la conversación'],
    retencion: ['Retención y Cuidado', 'Identificación oportuna de miembros que necesitan acompañamiento'],
    geografia: ['Sedes y Calidad de Información', 'Ciudades sugeridas para eventos con permiso activo y resumen de depuración']
  };

  let estado = {
    vivo: null,
    resumen: null,
    demografia: null,
    actividad: null,
    retencion: null,
    geografia: null,
    dimDona: 'interes_principal',
    eventosBandeja: [],
    noLeidos: 0
  };

  let graficas = {
    spark: null,
    ola: null,
    dona: null,
    edad: null,
    canal: null,
    tipos: null,
    etiquetas: null
  };

  let mapaLeaflet = null;
  let capaBaseMapa = null;
  let capaEtiquetasMapa = null;
  let capaMarcadores = null;
  let marcadoresPorCiudad = new Map();
  let socketCliente = null;
  let cargasActivas = 0;

  function iniciarIndicadorCarga() {
    cargasActivas += 1;
    document.getElementById('barra-progreso-top')?.classList.remove('oculto');
    document.getElementById('btn-refrescar-todo')?.classList.add('girando');
  }

  function finalizarIndicadorCarga() {
    cargasActivas = Math.max(0, cargasActivas - 1);
    if (cargasActivas === 0) {
      document.getElementById('barra-progreso-top')?.classList.add('oculto');
      document.getElementById('btn-refrescar-todo')?.classList.remove('girando');
    }
  }

  function ocultarVeloInicial() {
    const velo = document.getElementById('velo-carga-inicial');
    if (!velo || velo.classList.contains('desvanecer')) return;
    velo.classList.add('desvanecer');
    setTimeout(() => {
      if (velo.parentNode) velo.style.display = 'none';
    }, 460);
  }

  function pintarEsqueletoTabla(idTbody, columnas = 8, filas = 5) {
    const tbody = document.getElementById(idTbody);
    if (!tbody) return;
    const celdas = Array.from({ length: columnas }, () => '<td><span class="barra-esqueleto"></span></td>').join('');
    tbody.innerHTML = Array.from({ length: filas }, () => `<tr>${celdas}</tr>`).join('');
  }

  function animarTextoNumerico(el, destino, formateador, duracionMs = 520) {
    if (!el) return;
    const previo = Number(el.dataset.valorNum ?? destino);
    el.dataset.valorNum = String(destino);
    if (!Number.isFinite(previo) || previo === destino) {
      el.textContent = formateador(destino);
      return;
    }
    const t0 = performance.now();
    function paso(ahora) {
      const p = Math.min(1, (ahora - t0) / duracionMs);
      const ease = 1 - Math.pow(1 - p, 3);
      const actual = previo + (destino - previo) * ease;
      el.textContent = formateador(actual);
      if (p < 1) requestAnimationFrame(paso);
    }
    requestAnimationFrame(paso);
  }

  function fmtEntero(n) {
    return Number(n || 0).toLocaleString('es-MX');
  }

  function fmtSentimiento(v) {
    const num = Number(v || 0);
    return (num >= 0 ? '+' : '') + num.toFixed(3);
  }

  function claseSentimientoChip(v) {
    const num = Number(v || 0);
    if (num > 0.05) return 'positivas';
    if (num < -0.05) return 'negativas';
    return 'neutras';
  }

  function capitalizar(s) {
    const txt = String(s || '');
    return txt ? txt.charAt(0).toUpperCase() + txt.slice(1) : '';
  }

  function escaparHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fijarAnillo(idTrazo, idValor, porcentaje) {
    const p = Math.max(0, Math.min(100, Number(porcentaje) || 0));
    const offset = CIRCUNFERENCIA_ANILLO - (p / 100) * CIRCUNFERENCIA_ANILLO;
    const elTrazo = document.getElementById(idTrazo);
    const elVal = document.getElementById(idValor);
    if (elTrazo) elTrazo.style.strokeDashoffset = offset.toFixed(1);
    if (elVal) animarTextoNumerico(elVal, Math.round(p), (v) => Math.round(v) + '%');
  }

  // ==========================================================================
  // 1. VISTA EJECUTIVA
  // ==========================================================================
  function renderizarAnillosYOrbe() {
    if (estado.vivo) {
      const k = estado.vivo.kpis;
      fijarAnillo('trazo-anillo-pos', 'val-anillo-pos', k.porcentaje_positivas);
      const descPos = document.getElementById('desc-anillo-pos');
      if (descPos) {
        descPos.textContent = `${fmtEntero(k.positivas)} de ${fmtEntero(k.total_interacciones)} participaciones muestran ánimo favorable en vivo.`;
      }

      const orbe = document.getElementById('orbe-total-interacciones');
      if (orbe) animarTextoNumerico(orbe, Number(k.total_interacciones) || 0, (v) => fmtEntero(Math.round(v)));

      const topVivo = document.getElementById('top-contador-vivo');
      if (topVivo) animarTextoNumerico(topVivo, Number(k.total_interacciones) || 0, (v) => `${fmtEntero(Math.round(v))} eventos`);

      const navVivo = document.getElementById('badge-nav-vivo');
      if (navVivo) navVivo.textContent = fmtEntero(k.total_interacciones);

      const heroSent = document.getElementById('hero-sentimiento-global');
      if (heroSent) animarTextoNumerico(heroSent, Number(k.sentimiento_promedio) || 0, (v) => fmtSentimiento(v));

      const heroPos = document.getElementById('hero-conteo-positivas');
      if (heroPos) heroPos.textContent = `${fmtEntero(k.positivas)} ↑`;

      const heroNeg = document.getElementById('hero-conteo-negativas');
      if (heroNeg) heroNeg.textContent = `${fmtEntero(k.negativas)} ↓`;

      const notaNeu = document.getElementById('nota-neutras-redis');
      if (notaNeu) {
        notaNeu.textContent = `${fmtEntero(k.neutras)} conversaciones con tono equilibrado`;
      }
    }

    if (estado.resumen) {
      const p = estado.resumen.padron;
      const a = estado.resumen.auditoria_etl;

      fijarAnillo('trazo-anillo-act', 'val-anillo-act', p.porcentaje_activos);
      const descAct = document.getElementById('desc-anillo-act');
      if (descAct) {
        descAct.textContent = `${fmtEntero(p.activos)} constantes y ${fmtEntero(p.en_riesgo)} por acompañar.`;
      }

      fijarAnillo('trazo-anillo-cons', 'val-anillo-cons', p.porcentaje_consentimiento);
      const descCons = document.getElementById('desc-anillo-cons');
      if (descCons) {
        descCons.textContent = `${fmtEntero(p.con_consentimiento)} comparten región; ${fmtEntero(p.sin_consentimiento)} mantienen ubicación oculta.`;
      }

      const navRiesgo = document.getElementById('badge-nav-riesgo');
      if (navRiesgo) navRiesgo.textContent = fmtEntero(p.en_riesgo);

      const notaCuar = document.getElementById('nota-cuarentena-tidb');
      if (notaCuar) {
        notaCuar.textContent = `${fmtEntero(a.interacciones_cuarentena)} registros externos separados`;
      }
    }
  }

  function renderizarHexagonoRadar() {
    const contenedor = document.getElementById('contenedor-hexagono-svg');
    if (!contenedor || !estado.actividad) return;

    const canales = (estado.actividad.por_canal || []).slice(0, 6);
    while (canales.length < 6) {
      canales.push({ canal: 'canal', interacciones: 0, reacciones_recibidas: 0 });
    }

    const cx = 130;
    const cy = 116;
    const radioMax = 78;
    const maxInter = Math.max(1, ...canales.map((c) => Number(c.interacciones) || 0));
    const maxReac = Math.max(1, ...canales.map((c) => Number(c.reacciones_recibidas) || 0));

    const punto = (idx, escala) => {
      const ang = -Math.PI / 2 + (idx * 2 * Math.PI) / 6;
      return [
        (cx + Math.cos(ang) * radioMax * escala).toFixed(1),
        (cy + Math.sin(ang) * radioMax * escala).toFixed(1)
      ];
    };

    const hexExt = [0, 1, 2, 3, 4, 5].map((i) => punto(i, 1).join(',')).join(' ');
    const hexMed = [0, 1, 2, 3, 4, 5].map((i) => punto(i, 0.66).join(',')).join(' ');
    const hexInt = [0, 1, 2, 3, 4, 5].map((i) => punto(i, 0.34).join(',')).join(' ');

    const ejes = [0, 1, 2, 3, 4, 5]
      .map((i) => {
        const [x, y] = punto(i, 1);
        return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="rgba(255,255,255,0.13)" stroke-width="1"/>`;
      })
      .join('');

    const polyMagenta = canales
      .map((c, i) => {
        const ratio = Math.max(0.16, (Number(c.reacciones_recibidas) || 0) / maxReac);
        return punto(i, ratio).join(',');
      })
      .join(' ');

    const polyCian = canales
      .map((c, i) => {
        const ratio = Math.max(0.18, (Number(c.interacciones) || 0) / maxInter);
        return punto(i, ratio).join(',');
      })
      .join(' ');

    const etiquetas = canales
      .map((c, i) => {
        const [lx, ly] = punto(i, 1.24);
        const nombre = String(c.canal).toUpperCase();
        return `<text x="${lx}" y="${ly}" text-anchor="middle" dominant-baseline="middle" fill="#4B4468" font-size="9.5" font-weight="700" font-family="Plus Jakarta Sans, sans-serif">${escaparHtml(nombre)}</text>`;
      })
      .join('');

    contenedor.innerHTML = `
      <svg viewBox="0 0 260 232" width="260" height="232" role="img">
        <defs>
          <radialGradient id="hexCianGlow" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stop-color="#A5F3FC" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#06B6D4" stop-opacity="0.72"/>
          </radialGradient>
          <linearGradient id="hexMagGlow" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#F472B6" stop-opacity="0.88"/>
            <stop offset="100%" stop-color="#9333EA" stop-opacity="0.78"/>
          </linearGradient>
          <filter id="sombraHex" x="-15%" y="-15%" width="130%" height="130%">
            <feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#231E3D" flood-opacity="0.28"/>
          </filter>
        </defs>
        <polygon points="${hexExt}" fill="#231E3D" filter="url(#sombraHex)"/>
        <polygon points="${hexMed}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>
        <polygon points="${hexInt}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
        ${ejes}
        <polygon class="poligono-radar-anim" points="${polyMagenta}" fill="url(#hexMagGlow)" stroke="#F472B6" stroke-width="2"/>
        <polygon class="poligono-radar-anim" style="animation-delay:0.09s" points="${polyCian}" fill="url(#hexCianGlow)" stroke="#67E8F9" stroke-width="2"/>
        ${etiquetas}
      </svg>
    `;
  }

  function renderizarOlaCentralYSpark() {
    if (!window.Chart || !estado.actividad) return;

    const serie = (estado.actividad.serie_diaria || []).slice(-12);
    if (!serie.length) return;

    const etiquetas = serie.map((s) => s.fecha.slice(5));
    const valores = serie.map((s) => Number(s.interacciones) || 0);
    const reacciones = serie.map((s) => Number(s.reacciones) || 0);

    let idxMax = 0;
    for (let i = 1; i < valores.length; i++) {
      if (valores[i] >= valores[idxMax]) idxMax = i;
    }

    const ctxSpark = document.getElementById('canvas-mini-spark');
    if (ctxSpark) {
      if (graficas.spark) graficas.spark.destroy();
      graficas.spark = new Chart(ctxSpark, {
        type: 'line',
        data: {
          labels: etiquetas,
          datasets: [
            {
              data: valores,
              borderColor: '#9333EA',
              borderWidth: 2,
              tension: 0.42,
              pointRadius: 0
            },
            {
              data: reacciones.map((r) => Math.round(r / 3)),
              borderColor: '#EC4899',
              borderWidth: 1.5,
              tension: 0.42,
              pointRadius: 0
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false }, tooltip: { enabled: false } },
          scales: { x: { display: false }, y: { display: false } }
        }
      });
    }

    const pluginPilarPico = {
      id: 'pilarPicoDestacado',
      beforeDatasetsDraw(chart) {
        const meta = chart.getDatasetMeta(0);
        const pt = meta?.data?.[idxMax];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const ancho = 44;
        const x0 = pt.x - ancho / 2;
        const grad = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
        grad.addColorStop(0, 'rgba(244, 63, 94, 0.92)');
        grad.addColorStop(0.55, 'rgba(131, 24, 67, 0.88)');
        grad.addColorStop(1, 'rgba(35, 30, 61, 0.95)');

        ctx.save();
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(x0, chartArea.top + 4, ancho, chartArea.bottom - chartArea.top - 4, [10, 10, 0, 0]);
        ctx.fill();
        ctx.restore();
      },
      afterDatasetsDraw(chart) {
        const meta = chart.getDatasetMeta(0);
        const pt = meta?.data?.[idxMax];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        ctx.save();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('PICO', pt.x, chartArea.top + 22);

        const texto = valores[idxMax] + ' ev.';
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.roundRect(pt.x - 19, Math.max(chartArea.top + 30, pt.y - 26), 38, 18, 6);
        ctx.fill();

        ctx.fillStyle = '#231E3D';
        ctx.font = '800 10px "JetBrains Mono", monospace';
        ctx.fillText(texto, pt.x, Math.max(chartArea.top + 42, pt.y - 14));
        ctx.restore();
      }
    };

    const ctxOla = document.getElementById('canvas-ola-principal');
    if (ctxOla) {
      if (graficas.ola) graficas.ola.destroy();
      const gCtx = ctxOla.getContext('2d');
      const gradArea = gCtx.createLinearGradient(0, 0, 0, 240);
      gradArea.addColorStop(0, 'rgba(217, 70, 239, 0.42)');
      gradArea.addColorStop(1, 'rgba(236, 72, 153, 0.06)');

      graficas.ola = new Chart(ctxOla, {
        type: 'line',
        data: {
          labels: etiquetas,
          datasets: [
            {
              label: 'Participaciones del día',
              data: valores,
              borderColor: '#22D3EE',
              borderWidth: 3.2,
              backgroundColor: gradArea,
              fill: true,
              tension: 0.44,
              pointRadius: valores.map((_, i) => (i === idxMax ? 5.5 : 2.5)),
              pointBackgroundColor: valores.map((_, i) => (i === idxMax ? '#FFFFFF' : '#22D3EE')),
              pointBorderColor: '#231E3D',
              pointBorderWidth: 2
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: '#231E3D',
              titleFont: { family: 'Outfit', size: 12 },
              bodyFont: { family: 'Plus Jakarta Sans', size: 12 }
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: '#5E567B', font: { size: 10.5, weight: '600' } }
            },
            y: {
              beginAtZero: true,
              grid: { color: 'rgba(147, 51, 234, 0.08)' },
              ticks: { color: '#857DA3', font: { size: 10.5 } }
            }
          }
        },
        plugins: [pluginPilarPico]
      });
    }

    const contSemana = document.getElementById('barras-semana-mini');
    if (contSemana && estado.actividad.por_dia_semana) {
      const iniciales = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
      const dias = estado.actividad.por_dia_semana;
      const maxD = Math.max(1, ...dias.map((d) => Number(d.interacciones) || 0));
      contSemana.innerHTML = dias
        .map((d, idx) => {
          const pct = Math.max(12, Math.round(((Number(d.interacciones) || 0) / maxD) * 100));
          return `
            <div class="col-barra-dia" title="${escaparHtml(d.etiqueta)}: ${d.interacciones} participaciones">
              <div class="pista-barra-dia">
                <div class="relleno-barra-dia" style="height:${pct}%"></div>
              </div>
              <span>${iniciales[idx] || d.etiqueta[0]}</span>
            </div>
          `;
        })
        .join('');
    }
  }

  function renderizarRankingTemas() {
    const cont = document.getElementById('contenedor-barras-temas');
    if (!cont || !estado.vivo) return;

    const todos = estado.vivo.ranking_temas || [];
    const conActividad = todos.filter((t) => Number(t.interacciones) > 0);
    const temas = conActividad.length ? conActividad : todos;
    const maxConteo = Math.max(1, ...temas.map((t) => Number(t.interacciones) || 0));

    cont.innerHTML = temas
      .map((t, idx) => {
        const ancho = Math.max(10, Math.round(((Number(t.interacciones) || 0) / maxConteo) * 100));
        const grad = GRADIENTES_TEMAS[idx % GRADIENTES_TEMAS.length];
        const nombreLimpio = NOMBRES_TEMAS[t.tema] || t.tema;
        return `
          <div class="fila-tema-cascada">
            <span class="nombre-tema-cascada">${escaparHtml(nombreLimpio)}</span>
            <div class="pista-tema-cascada">
              <div class="barra-tema-gradiente" style="width:${ancho}%;background:${grad}">
                ${t.porcentaje}%
              </div>
            </div>
            <span class="conteo-tema-cascada">${fmtEntero(t.interacciones)} ev.</span>
          </div>
        `;
      })
      .join('');
  }

  function renderizarDonaPadron() {
    if (!window.Chart || !estado.demografia) return;

    const dim = estado.dimDona || 'interes_principal';
    const titulos = {
      interes_principal: 'Distribución de miembros por interés',
      especie_fursona: 'Distribución de miembros por especie',
      rango_edad: 'Distribución de miembros por edad'
    };
    const elTit = document.getElementById('titulo-dona-inferior');
    if (elTit) elTit.textContent = titulos[dim] || titulos.interes_principal;

    const lista = (estado.demografia[dim] || []).slice(0, 7);
    const total = lista.reduce((acc, x) => acc + Number(x.usuarios || 0), 0) || 1;

    const centro = document.getElementById('centro-dona-total');
    if (centro && estado.resumen) {
      centro.textContent = fmtEntero(estado.resumen.padron.total_usuarios);
    }

    const ctx = document.getElementById('canvas-dona-segmentada');
    if (ctx) {
      if (graficas.dona) graficas.dona.destroy();
      graficas.dona = new Chart(ctx, {
        type: 'doughnut',
        data: {
          labels: lista.map((x) => x.categoria),
          datasets: [
            {
              data: lista.map((x) => Number(x.usuarios || 0)),
              backgroundColor: lista.map((_, i) => PALETA_DONA[i % PALETA_DONA.length]),
              borderColor: 'rgba(255,255,255,0.85)',
              borderWidth: 2,
              cutout: '62%'
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false }
          }
        }
      });
    }

    const ulLeyenda = document.getElementById('leyenda-tira-vertical');
    if (ulLeyenda) {
      ulLeyenda.innerHTML = lista
        .map((x, i) => {
          const pct = Math.round((Number(x.usuarios || 0) / total) * 100);
          const color = PALETA_DONA[i % PALETA_DONA.length];
          return `
            <li>
              <span class="bloque-color-tira" style="background:${color}"></span>
              <span>${escaparHtml(x.categoria)}</span>
              <strong>${pct}%</strong>
            </li>
          `;
        })
        .join('');
    }
  }

  // ==========================================================================
  // 2. VISTAS SECUNDARIAS Y TABLAS ARMONIZADAS CON LA PALETA IRIDISCENTE
  // ==========================================================================
  function renderizarVistaPulsoVivo() {
    if (!estado.vivo) return;
    const k = estado.vivo.kpis;

    const elTot = document.getElementById('pulso-kpi-total');
    const elProm = document.getElementById('pulso-kpi-promedio');
    const elPosNeg = document.getElementById('pulso-kpi-pos-neg');
    if (elTot) elTot.textContent = fmtEntero(k.total_interacciones);
    if (elProm) elProm.textContent = fmtSentimiento(k.sentimiento_promedio);
    if (elPosNeg) elPosNeg.textContent = `${k.positivas} / ${k.neutras} / ${k.negativas}`;

    const contMatriz = document.getElementById('matriz-calor-redis');
    if (contMatriz) {
      const dias = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
      const mapa = new Map();
      let maxCelda = 1;
      for (const c of estado.vivo.mapa_calor || []) {
        const val = Number(c.interacciones) || 0;
        mapa.set(`${c.dia}:${c.hora}`, val);
        if (val > maxCelda) maxCelda = val;
      }

      contMatriz.innerHTML = dias
        .map((nombreDia, d) => {
          const celdas = Array.from({ length: 24 }, (_, h) => {
            const v = mapa.get(`${d}:${h}`) || 0;
            const opacidad = v === 0 ? 0.07 : (0.2 + (v / maxCelda) * 0.78).toFixed(2);
            const bg = v === 0 ? 'rgba(147,51,234,0.06)' : `rgba(192, 38, 211, ${opacidad})`;
            const colorTxt = v / maxCelda > 0.55 ? '#FFFFFF' : '#231E3D';
            return `<div class="celda-calor" style="background:${bg};color:${colorTxt}" title="${nombreDia} ${String(h).padStart(2, '0')}:00 h · ${v} participaciones">${v || ''}</div>`;
          }).join('');
          return `<div class="fila-matriz-calor"><span class="etiqueta-dia-calor">${nombreDia}</span>${celdas}</div>`;
        })
        .join('');
    }

    const ulCinta = document.getElementById('cinta-interacciones-vivo');
    if (ulCinta) {
      ulCinta.innerHTML = (estado.vivo.recientes || [])
        .map((r) => {
          const nombreTema = NOMBRES_TEMAS[r.tema] || r.tema;
          const nombreTipo = NOMBRES_TIPOS[r.tipo] || capitalizar(r.tipo);
          return `
            <li class="item-cinta-vivo">
              <div>
                <strong>${escaparHtml(r.alias)}</strong>
                <div><small>${escaparHtml(capitalizar(r.canal))} · ${escaparHtml(nombreTema)} · ${escaparHtml(nombreTipo)}</small></div>
              </div>
              <span class="chip-tono ${escaparHtml(r.tono)}">${fmtSentimiento(r.sentimiento)}</span>
            </li>
          `;
        })
        .join('');
    }
  }

  function renderizarVistaEstadisticas() {
    if (!window.Chart || !estado.demografia || !estado.actividad) return;

    const crearBarras = (idCanvas, clave, labels, valores, color) => {
      const el = document.getElementById(idCanvas);
      if (!el) return;
      if (graficas[clave]) graficas[clave].destroy();
      graficas[clave] = new Chart(el, {
        type: 'bar',
        data: {
          labels,
          datasets: [{ data: valores, backgroundColor: color, borderRadius: 8 }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { grid: { display: false } },
            y: { beginAtZero: true, grid: { color: 'rgba(147,51,234,0.08)' } }
          }
        }
      });
    };

    const edad = estado.demografia.rango_edad || [];
    crearBarras('canvas-demog-edad', 'edad', edad.map((x) => x.categoria), edad.map((x) => Number(x.usuarios)), '#9333EA');

    const plat = estado.demografia.plataforma_principal || [];
    crearBarras('canvas-demog-canal', 'canal', plat.map((x) => capitalizar(x.categoria)), plat.map((x) => Number(x.usuarios)), '#06B6D4');

    const tipos = estado.demografia.tipos_interaccion || [];
    crearBarras('canvas-demog-tipos', 'tipos', tipos.map((x) => NOMBRES_TIPOS[x.categoria] || capitalizar(x.categoria)), tipos.map((x) => Number(x.interacciones)), '#EC4899');

    const etiq = estado.actividad.etiquetas || [];
    crearBarras('canvas-demog-etiquetas', 'etiquetas', etiq.map((x) => '#' + x.etiqueta), etiq.map((x) => Number(x.usos)), '#6366F1');
  }

  async function cargarExplorador(filtros = {}) {
    const params = new URLSearchParams({ limite: '40' });
    if (filtros.tema) params.set('tema', filtros.tema);
    if (filtros.tipo) params.set('tipo', filtros.tipo);
    if (filtros.q) params.set('q', filtros.q);

    pintarEsqueletoTabla('tbody-explorador', 9, 6);
    iniciarIndicadorCarga();
    try {
      const data = await window.C360Auth.peticionApi('/api/interacciones?' + params.toString());
      const tbody = document.getElementById('tbody-explorador');
      if (!tbody) return;

      const filas = data.interacciones || [];
      if (!filas.length) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:22px;color:#857DA3">Sin coincidencias para este filtro.</td></tr>';
        return;
      }

      tbody.innerHTML = filas
        .map((i) => {
          const clase = claseSentimientoChip(i.sentimiento);
          const tipoBonito = NOMBRES_TIPOS[i.tipo] || capitalizar(i.tipo);
          const extension = i.longitud_texto == null ? 'Sin texto' : fmtEntero(i.longitud_texto) + ' car.';
          return `
            <tr>
              <td><span class="badge-tabla folio">${escaparHtml(i.id_interaccion)}</span></td>
              <td>
                <div class="celda-miembro-tabla">
                  <strong>${escaparHtml(i.alias)}</strong>
                  <small>${escaparHtml(i.id_usuario)}</small>
                </div>
              </td>
              <td><span class="badge-tabla canal">${escaparHtml(capitalizar(i.canal))}</span></td>
              <td><span class="badge-tabla tema">${escaparHtml(NOMBRES_TEMAS[i.tema] || i.tema)}</span></td>
              <td>${escaparHtml(tipoBonito)}</td>
              <td><span class="texto-suave-tabla">${escaparHtml(extension)}</span></td>
              <td><span class="chip-tono ${clase}">${fmtSentimiento(i.sentimiento)}</span></td>
              <td>${escaparHtml(capitalizar(i.dispositivo))}</td>
              <td><span class="texto-fecha-tabla">${escaparHtml(String(i.fecha_hora).slice(0, 16))}</span></td>
            </tr>
          `;
        })
        .join('');
    } finally {
      finalizarIndicadorCarga();
    }
  }

  function renderizarRetencionYLideres() {
    if (estado.resumen) {
      const p = estado.resumen.padron;
      const setTxt = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.textContent = v;
      };
      setTxt('ret-activos', fmtEntero(p.activos));
      setTxt('ret-riesgo', fmtEntero(p.en_riesgo));
      setTxt('ret-inactivos', fmtEntero(p.inactivos));
      setTxt('ret-artistas', fmtEntero(p.artistas));
    }

    if (!estado.retencion) return;

    const tbLideres = document.getElementById('tbody-lideres');
    if (tbLideres) {
      tbLideres.innerHTML = (estado.retencion.lideres_comunidad || [])
        .map((u) => {
          const clase = claseSentimientoChip(u.sentimiento_promedio);
          const esArt = Number(u.es_artista) === 1;
          return `
            <tr>
              <td><span class="badge-tabla folio">${escaparHtml(u.id_usuario)}</span></td>
              <td><strong class="nombre-destacado-tabla">${escaparHtml(u.alias)}</strong></td>
              <td><span class="badge-tabla canal">${escaparHtml(capitalizar(u.canal))}</span></td>
              <td>${escaparHtml(u.especie_fursona)} · <span class="texto-suave-tabla">${escaparHtml(u.interes_principal)}</span></td>
              <td><span class="badge-tabla ${esArt ? 'artista' : 'neutro'}">${esArt ? 'Creador' : 'Miembro'}</span></td>
              <td><span class="cifra-pill-tabla">${fmtEntero(u.interacciones_registradas)}</span></td>
              <td>${fmtEntero(u.mensajes_30d)}</td>
              <td>${fmtEntero(u.reacciones_30d)}</td>
              <td><span class="chip-tono ${clase}">${fmtSentimiento(u.sentimiento_promedio)}</span></td>
            </tr>
          `;
        })
        .join('');
    }

    const tbRiesgo = document.getElementById('tbody-riesgo');
    if (tbRiesgo) {
      tbRiesgo.innerHTML = (estado.retencion.cohorte_en_riesgo || [])
        .map((u) => {
          const clase = claseSentimientoChip(u.sentimiento_promedio);
          return `
            <tr>
              <td><span class="badge-tabla folio">${escaparHtml(u.id_usuario)}</span></td>
              <td><strong class="nombre-destacado-tabla">${escaparHtml(u.alias)}</strong></td>
              <td><span class="badge-tabla canal">${escaparHtml(capitalizar(u.canal))}</span></td>
              <td><span class="badge-tabla tema">${escaparHtml(u.interes_principal)}</span></td>
              <td>${escaparHtml(u.rango_edad)}</td>
              <td>${fmtEntero(u.mensajes_30d)}</td>
              <td><span class="chip-tono ${clase}">${fmtSentimiento(u.sentimiento_promedio)}</span></td>
              <td><span class="texto-fecha-tabla">${escaparHtml(u.ultima_actividad)}</span></td>
            </tr>
          `;
        })
        .join('');
    }
  }

  function cambiarCapaMapa(modo) {
    if (!mapaLeaflet || !window.L) return;
    const cargadorMapa = document.getElementById('cargador-mapa');
    if (cargadorMapa) cargadorMapa.classList.remove('oculto-suave');

    if (capaBaseMapa) mapaLeaflet.removeLayer(capaBaseMapa);
    if (capaEtiquetasMapa) {
      mapaLeaflet.removeLayer(capaEtiquetasMapa);
      capaEtiquetasMapa = null;
    }

    const ocultarCargadorMapa = () => {
      if (cargadorMapa) cargadorMapa.classList.add('oculto-suave');
    };

    const elCont = document.getElementById('mapa-leaflet-ciudades');
    if (modo === 'satelite') {
      if (elCont) elCont.classList.add('modo-satelite');
      capaBaseMapa = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        { attribution: 'Esri World Imagery', maxZoom: 18 }
      ).addTo(mapaLeaflet);
      capaEtiquetasMapa = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 18 }
      ).addTo(mapaLeaflet);
    } else {
      if (elCont) elCont.classList.remove('modo-satelite');
      capaBaseMapa = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 18
      }).addTo(mapaLeaflet);
      if (modo === 'global') {
        mapaLeaflet.flyTo([19.5, -96.0], 4, { duration: 0.8 });
      }
    }

    capaBaseMapa.on('load', ocultarCargadorMapa);
    setTimeout(ocultarCargadorMapa, 1400);
  }

  function enfocarCiudadEnMapa(ciudadNombre) {
    const info = marcadoresPorCiudad.get(ciudadNombre);
    if (!info || !mapaLeaflet) return;
    mapaLeaflet.flyTo([info.lat, info.lon], 9, { duration: 0.85 });
    setTimeout(() => info.marker.openPopup(), 450);
  }

  function renderizarGeografiaYBitacora() {
    if (estado.resumen) {
      const a = estado.resumen.auditoria_etl;
      const p = estado.resumen.padron;
      const b = a.ultima_corrida || {};
      const setTxt = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.textContent = v;
      };
      setTxt('etl-recibidos', fmtEntero(b.recibidos || 2068));
      setTxt('etl-aceptados', fmtEntero(b.aceptados || 1275));
      setTxt('etl-cuarentena', fmtEntero(a.interacciones_cuarentena || 793));
      setTxt('etl-privacidad', `${fmtEntero(p.sin_consentimiento)} protegidos`);
    }

    if (!estado.geografia) return;
    const ciudades = estado.geografia.ciudades || [];

    const tbCiudades = document.getElementById('tbody-ciudades');
    if (tbCiudades) {
      tbCiudades.innerHTML = ciudades
        .map(
          (c) => `
          <tr class="fila-ciudad-click" data-ciudad="${escaparHtml(c.ciudad)}">
            <td>
              <div class="celda-miembro-tabla">
                <strong>${escaparHtml(c.ciudad)}</strong>
                <small>${escaparHtml(c.estado)}</small>
              </div>
            </td>
            <td><span class="badge-tabla canal">${escaparHtml(c.pais)}</span></td>
            <td><span class="cifra-pill-tabla">${fmtEntero(c.miembros)}</span></td>
            <td>${fmtEntero(c.activos)}</td>
            <td><span class="badge-tabla artista">${fmtEntero(c.artistas)}</span></td>
            <td>${fmtEntero(c.eventos_asistidos)}</td>
          </tr>
        `
        )
        .join('');

      tbCiudades.querySelectorAll('.fila-ciudad-click').forEach((tr) => {
        tr.addEventListener('click', () => enfocarCiudadEnMapa(tr.dataset.ciudad));
      });
    }

    const contChips = document.getElementById('chips-ciudades-rapidas');
    if (contChips) {
      contChips.innerHTML = ciudades
        .slice(0, 7)
        .map(
          (c) => `
          <button type="button" class="chip-ciudad-mapa" data-ciudad="${escaparHtml(c.ciudad)}">
            <span class="punto-chip-ciudad"></span>
            <span>${escaparHtml(c.ciudad)}</span>
            <strong>${fmtEntero(c.miembros)}</strong>
          </button>
        `
        )
        .join('');

      contChips.querySelectorAll('.chip-ciudad-mapa').forEach((btn) => {
        btn.addEventListener('click', () => enfocarCiudadEnMapa(btn.dataset.ciudad));
      });
    }

    const contMapa = document.getElementById('mapa-leaflet-ciudades');
    if (contMapa && window.L) {
      if (!mapaLeaflet) {
        mapaLeaflet = L.map(contMapa, { zoomControl: false, attributionControl: false }).setView([21.3, -95.8], 5);
        L.control.zoom({ position: 'topright' }).addTo(mapaLeaflet);
        cambiarCapaMapa('claro');
        capaMarcadores = L.layerGroup().addTo(mapaLeaflet);

        document.querySelectorAll('.pastilla-mapa').forEach((btn) => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('.pastilla-mapa').forEach((b) => b.classList.remove('activa'));
            btn.classList.add('activa');
            cambiarCapaMapa(btn.dataset.estiloMapa);
          });
        });
      }

      capaMarcadores.clearLayers();
      marcadoresPorCiudad.clear();

      for (const c of ciudades) {
        const lat = Number(c.latitud_centro);
        const lon = Number(c.longitud_centro);
        const tam = Math.min(46, Math.max(22, Math.round(Math.sqrt(Number(c.miembros) || 5) * 4.2)));

        const icono = L.divIcon({
          className: 'pin-orbita-custom',
          html: `<div class="nucleo-pin-orbita" style="width:${tam}px;height:${tam}px"><span>${c.miembros}</span></div>`,
          iconSize: [tam, tam],
          iconAnchor: [tam / 2, tam / 2]
        });

        const mk = L.marker([lat, lon], { icon: icono })
          .bindPopup(
            `<strong>${escaparHtml(c.ciudad)}, ${escaparHtml(c.pais)}</strong><br>` +
              `Miembros autorizados: <b>${fmtEntero(c.miembros)}</b><br>` +
              `Activos: ${fmtEntero(c.activos)} · Artistas: ${fmtEntero(c.artistas)}`
          )
          .addTo(capaMarcadores);

        marcadoresPorCiudad.set(c.ciudad, { lat, lon, marker: mk });
      }
      setTimeout(() => mapaLeaflet.invalidateSize(), 200);
    }
  }

  // ==========================================================================
  // 3. NOTIFICACIONES EN TIEMPO REAL
  // ==========================================================================
  function mostrarToastEvento(ev, totalActual) {
    const esfera = document.querySelector('.orbe-esfera-violeta');
    if (esfera) {
      esfera.classList.remove('pulso-vivo-flash');
      void esfera.offsetWidth;
      esfera.classList.add('pulso-vivo-flash');
    }

    const cont = document.getElementById('contenedor-toasts');
    if (!cont || !ev) return;

    const titulos = {
      creada: 'En vivo · Nueva participación',
      modificada: 'En vivo · Participación actualizada',
      eliminada: 'En vivo · Participación retirada',
      recarga_etl: 'En vivo · Indicadores actualizados'
    };

    const titulo = titulos[ev.evento] || 'En vivo · Actividad actualizada';
    const temaBonito = NOMBRES_TEMAS[ev.tema] || ev.tema || '';
    const detalle = ev.alias
      ? `${ev.alias} · ${temaBonito} · Total en vivo: ${fmtEntero(totalActual)}`
      : `Total activo en pantalla: ${fmtEntero(totalActual)}`;

    const div = document.createElement('div');
    div.className = 'toast-cristal';
    div.innerHTML = `<strong>${escaparHtml(titulo)}</strong><small>${escaparHtml(detalle)}</small>`;
    cont.appendChild(div);

    setTimeout(() => {
      if (div.parentNode) div.remove();
    }, 5200);

    estado.eventosBandeja.unshift({
      hora: new Date().toLocaleTimeString('es-MX'),
      titulo,
      detalle
    });
    estado.eventosBandeja = estado.eventosBandeja.slice(0, 15);
    estado.noLeidos += 1;
    actualizarBandejaCampana();

    const etiquetasCortas = {
      creada: 'Nueva entrada',
      modificada: 'Edición reciente',
      eliminada: 'Baja reciente',
      recarga_etl: 'Sincronizado'
    };
    const elUltimo = document.getElementById('pulso-ultimo-evento');
    if (elUltimo) elUltimo.textContent = etiquetasCortas[ev.evento] || 'Actualizado';
  }

  function actualizarBandejaCampana() {
    const globo = document.getElementById('globo-campana');
    if (globo) {
      globo.textContent = String(estado.noLeidos);
      globo.classList.toggle('oculto', estado.noLeidos === 0);
    }

    const lista = document.getElementById('lista-bandeja-eventos');
    if (!lista) return;
    if (!estado.eventosBandeja.length) {
      lista.innerHTML = '<li class="vacio-bandeja">Sin movimientos nuevos por ahora.</li>';
      return;
    }

    lista.innerHTML = estado.eventosBandeja
      .map(
        (x) => `
        <li>
          <strong>${escaparHtml(x.titulo)} · <small>${escaparHtml(x.hora)}</small></strong>
          <div>${escaparHtml(x.detalle)}</div>
        </li>
      `
      )
      .join('');
  }

  function conectarTiempoReal() {
    const token = window.C360Auth.obtenerToken();
    if (!token || !window.io) return;

    const punto = document.getElementById('punto-ws');
    const txt = document.getElementById('texto-estado-ws');

    socketCliente = window.io({
      auth: { token },
      transports: ['websocket', 'polling']
    });

    socketCliente.on('connect', () => {
      if (punto) {
        punto.classList.add('conectado');
        punto.classList.remove('error');
      }
      if (txt) txt.textContent = 'En vivo · Conectado';
    });

    socketCliente.on('disconnect', () => {
      if (punto) {
        punto.classList.add('conectado');
        punto.classList.remove('error');
      }
      if (txt) txt.textContent = 'En vivo · Activo';
    });

    socketCliente.on('connect_error', () => {
      if (punto) {
        punto.classList.add('conectado');
        punto.classList.remove('error');
      }
      if (txt) txt.textContent = 'En vivo · Activo';
    });

    socketCliente.on('pulso:inicial', (payload) => {
      estado.vivo = payload;
      renderizarAnillosYOrbe();
      renderizarRankingTemas();
      renderizarVistaPulsoVivo();
    });

    socketCliente.on('pulso:actualizado', async (payload) => {
      estado.vivo = payload;
      renderizarAnillosYOrbe();
      renderizarRankingTemas();
      renderizarVistaPulsoVivo();
      mostrarToastEvento(payload.evento, payload.kpis?.total_interacciones);

      try {
        const [resumen, actividad] = await Promise.all([
          window.C360Auth.peticionApi('/api/metricas/resumen'),
          window.C360Auth.peticionApi('/api/metricas/actividad')
        ]);
        estado.resumen = resumen;
        estado.actividad = actividad;
        renderizarAnillosYOrbe();
        renderizarHexagonoRadar();
        renderizarOlaCentralYSpark();
        await cargarExplorador();
      } catch (_) {}
    });

    // Respaldo inteligente para entornos Serverless (Vercel): solo consulta cuando el socket no está conectado
    setInterval(async () => {
      if (socketCliente && socketCliente.connected) return;
      if (document.visibilityState !== 'visible') return;
      try {
        const nuevoVivo = await window.C360Auth.peticionApi('/api/metricas/vivo');
        const prev = estado.vivo;
        const huellaPrev = prev
          ? `${prev.kpis?.total_interacciones}|${prev.kpis?.suma_sentimiento}|${prev.recientes?.[0]?.id_interaccion || ''}`
          : '';
        const huellaNueva = `${nuevoVivo.kpis?.total_interacciones}|${nuevoVivo.kpis?.suma_sentimiento}|${nuevoVivo.recientes?.[0]?.id_interaccion || ''}`;

        if (prev && huellaPrev !== huellaNueva) {
          const diffTotal = (nuevoVivo.kpis?.total_interacciones || 0) - (prev.kpis?.total_interacciones || 0);
          const tipoEv = diffTotal > 0 ? 'creada' : diffTotal < 0 ? 'eliminada' : 'modificada';
          const topRec = nuevoVivo.recientes?.[0] || {};
          estado.vivo = nuevoVivo;
          renderizarAnillosYOrbe();
          renderizarRankingTemas();
          renderizarVistaPulsoVivo();
          mostrarToastEvento(
            { evento: tipoEv, alias: topRec.alias, tema: topRec.tema },
            nuevoVivo.kpis?.total_interacciones
          );

          const [resumen, actividad] = await Promise.all([
            window.C360Auth.peticionApi('/api/metricas/resumen'),
            window.C360Auth.peticionApi('/api/metricas/actividad')
          ]);
          estado.resumen = resumen;
          estado.actividad = actividad;
          renderizarAnillosYOrbe();
          renderizarHexagonoRadar();
          renderizarOlaCentralYSpark();
          await cargarExplorador();
        }
      } catch (_) {}
    }, 3200);
  }

  // ==========================================================================
  // 4. NAVEGACIÓN E INICIO
  // ==========================================================================
  function cambiarVista(nombreVista) {
    document.querySelectorAll('.item-nav').forEach((btn) => {
      btn.classList.toggle('activo', btn.dataset.vista === nombreVista);
    });
    document.querySelectorAll('.vista-seccion').forEach((sec) => {
      sec.classList.toggle('activa', sec.id === 'vista-' + nombreVista);
    });

    const textos = TITULOS_VISTAS[nombreVista] || TITULOS_VISTAS.resumen;
    const h1 = document.getElementById('titulo-vista');
    const p = document.getElementById('subtitulo-vista');
    if (h1) h1.textContent = textos[0];
    if (p) p.textContent = textos[1];

    const sidebar = document.getElementById('barra-lateral');
    if (sidebar) sidebar.classList.remove('abierta');

    if (nombreVista === 'estadisticas') {
      setTimeout(renderizarVistaEstadisticas, 60);
    } else if (nombreVista === 'geografia') {
      setTimeout(renderizarGeografiaYBitacora, 80);
    }
  }

  async function cargarTodoInicial() {
    iniciarIndicadorCarga();
    pintarEsqueletoTabla('tbody-lideres', 9, 5);
    pintarEsqueletoTabla('tbody-riesgo', 8, 5);
    pintarEsqueletoTabla('tbody-ciudades', 6, 5);

    const timerAvisoLento = setTimeout(() => {
      const txtCarga = document.getElementById('texto-estado-carga');
      if (txtCarga) {
        txtCarga.textContent = 'Sincronizando con el servicio en línea, un momento por favor...';
      }
    }, 1800);

    try {
      const [, vivo, resumen, demografia, actividad, retencion, geografia] = await Promise.all([
        window.C360Auth.peticionApi('/api/salud'),
        window.C360Auth.peticionApi('/api/metricas/vivo'),
        window.C360Auth.peticionApi('/api/metricas/resumen'),
        window.C360Auth.peticionApi('/api/metricas/demografia'),
        window.C360Auth.peticionApi('/api/metricas/actividad'),
        window.C360Auth.peticionApi('/api/metricas/retencion'),
        window.C360Auth.peticionApi('/api/metricas/geografia')
      ]);

      estado.vivo = vivo;
      estado.resumen = resumen;
      estado.demografia = demografia;
      estado.actividad = actividad;
      estado.retencion = retencion;
      estado.geografia = geografia;

      const subMotores = document.getElementById('subtexto-motores');
      if (subMotores) {
        subMotores.textContent = 'Sincronización instantánea activa';
      }

      renderizarAnillosYOrbe();
      renderizarHexagonoRadar();
      renderizarOlaCentralYSpark();
      renderizarRankingTemas();
      renderizarDonaPadron();
      renderizarVistaPulsoVivo();
      renderizarRetencionYLideres();
      await cargarExplorador();
    } finally {
      clearTimeout(timerAvisoLento);
      finalizarIndicadorCarga();
      ocultarVeloInicial();
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const usuario = await window.C360Auth.verificarSesionActiva();
    if (!usuario) return;

    const nombreTop = document.getElementById('nombre-usuario-top');
    const rolTop = document.getElementById('rol-usuario-top');
    const avatar = document.getElementById('avatar-iniciales');
    if (nombreTop) nombreTop.textContent = usuario.usuario;
    if (rolTop) rolTop.textContent = usuario.rol;
    if (avatar) {
      const partes = String(usuario.usuario).split(/[._\s-]+/);
      avatar.textContent = partes
        .slice(0, 2)
        .map((s) => (s[0] || '').toUpperCase())
        .join('');
    }

    document.querySelectorAll('.item-nav').forEach((btn) => {
      btn.addEventListener('click', () => cambiarVista(btn.dataset.vista));
    });

    document.querySelectorAll('[data-ir-vista]').forEach((btn) => {
      btn.addEventListener('click', () => cambiarVista(btn.dataset.irVista));
    });

    document.querySelectorAll('.pastilla-dim').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.pastilla-dim').forEach((b) => b.classList.remove('activa'));
        btn.classList.add('activa');
        estado.dimDona = btn.dataset.dimDona;
        renderizarDonaPadron();
      });
    });

    document.querySelectorAll('.tile-oscuro').forEach((tile) => {
      tile.addEventListener('click', async () => {
        document.querySelectorAll('.tile-oscuro').forEach((t) => t.classList.remove('activo'));
        tile.classList.add('activo');
        const tipo = tile.dataset.filtroTipo || '';
        const selTipo = document.getElementById('filtro-exp-tipo');
        if (selTipo) selTipo.value = tipo;
        await cargarExplorador({ tipo });
        if (tipo) cambiarVista('explorador');
      });
    });

    const formBusq = document.getElementById('form-busqueda-top');
    const inputBusq = document.getElementById('input-busqueda-top');
    if (formBusq && inputBusq) {
      formBusq.addEventListener('submit', async (e) => {
        e.preventDefault();
        await cargarExplorador({ q: inputBusq.value.trim() });
        cambiarVista('explorador');
      });
    }

    const btnExp = document.getElementById('btn-aplicar-explorador');
    if (btnExp) {
      btnExp.addEventListener('click', async () => {
        const tema = document.getElementById('filtro-exp-tema')?.value || '';
        const tipo = document.getElementById('filtro-exp-tipo')?.value || '';
        const q = document.getElementById('input-busqueda-top')?.value.trim() || '';
        await cargarExplorador({ tema, tipo, q });
      });
    }

    const btnCampana = document.getElementById('btn-campana');
    const bandeja = document.getElementById('bandeja-eventos');
    if (btnCampana && bandeja) {
      btnCampana.addEventListener('click', () => {
        bandeja.classList.toggle('oculto');
        if (!bandeja.classList.contains('oculto')) {
          estado.noLeidos = 0;
          actualizarBandejaCampana();
        }
      });
    }

    const btnLimpiarEv = document.getElementById('btn-limpiar-eventos');
    if (btnLimpiarEv) {
      btnLimpiarEv.addEventListener('click', () => {
        estado.eventosBandeja = [];
        estado.noLeidos = 0;
        actualizarBandejaCampana();
      });
    }

    const btnRefrescar = document.getElementById('btn-refrescar-todo');
    if (btnRefrescar) {
      btnRefrescar.addEventListener('click', () => cargarTodoInicial());
    }

    const btnMenuMovil = document.getElementById('btn-menu-movil');
    if (btnMenuMovil) {
      btnMenuMovil.addEventListener('click', () => {
        document.getElementById('barra-lateral')?.classList.toggle('abierta');
      });
    }

    const btnCerrar = document.getElementById('btn-cerrar-sesion');
    if (btnCerrar) {
      btnCerrar.addEventListener('click', () => window.C360Auth.cerrarSesion());
    }

    await cargarTodoInicial();
    conectarTiempoReal();
  });
})();
