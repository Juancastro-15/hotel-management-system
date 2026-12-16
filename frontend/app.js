const API_URL = 'https://hotel-management-system-dun5.onrender.com/api';

// ============================================================================
// VARIABLES GLOBALES Y REFERENCIAS DE CAPTURA
// ============================================================================
let allRooms = [];
let allUsers = [];
let allVisitas = [];
let allReservas = [];
let manillasDisponiblesCache = [];
let inventarioBoletasCache = [];
let inventarioManillasCache = [];
let manillasDetalleCache = [];
let asignacionesManillasMap = new Map();
let pestanaVisitasActiva = 'todos';
let filtroRapidoConsultas = 'todos';
let loadedSections = new Set();
let isHandlingSessionExpiry = false;
let keepAliveIntervalId = null;
let currentPdfObjectUrl = null;

let currentVideoElement = null;
let currentCanvasElement = null;
let activePhotoInputTarget = null;
let activePhotoButtonTarget = null;
let mediaStream = null;
let habitacionesEdificioCache = [];

const PALETA_PANEL = {
  primario: '#0f294a',
  acento: '#0284c7',
  exito: '#059669',
  superficie: '#f8fafc',
  borde: '#cbd5e1'
};

const ESTADOS_MANILLA_NO_DISPONIBLES = new Set([
  'asignada',
  'ocupada',
  'usada',
  'perdida',
  'extraviada',
  'no_disponible',
  'bloqueada'
]);

function setElementText(id, text) {
  const el = document.getElementById(id);
  if (el) el.innerText = text ?? '';
}

function setElementValue(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value ?? '';
}

function escapeHtml(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function escapeJs(valor) {
  return String(valor ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r?\n/g, ' ');
}

function liberarObjectUrlSeguro(url) {
  if (url && typeof url === 'string' && url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch (err) {
      console.warn('No se pudo revocar ObjectURL:', err);
    }
  }
}

function isValidDateRange(fechaInicio, fechaFin) {
  if (!fechaInicio || !fechaFin) return false;
  const start = new Date(fechaInicio);
  const end = new Date(fechaFin);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false;
  return end > start;
}

function debounce(fn, delay = 200) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

function iniciarKeepAlive() {
  if (keepAliveIntervalId) return;
  const ping = () => {
    if (document.visibilityState === 'visible') {
      fetch(`${API_URL}/health`, { cache: 'no-store' }).catch(() => {});
    }
  };
  ping();
  keepAliveIntervalId = setInterval(ping, 4 * 60 * 1000);
}

function detenerKeepAlive() {
  if (keepAliveIntervalId) {
    clearInterval(keepAliveIntervalId);
    keepAliveIntervalId = null;
  }
}

async function ejecutarConBloqueoBoton(event, textoProcesando, fn) {
  const form = event?.target?.tagName === 'FORM' ? event.target : event?.target?.closest?.('form');
  const submitBtn =
    (event?.submitter) ||
    (form ? form.querySelector('button[type="submit"], input[type="submit"]') : null);

  if (submitBtn && submitBtn.dataset.busy === '1') {
    return;
  }

  const textoOriginal = submitBtn ? (submitBtn.tagName === 'INPUT' ? submitBtn.value : submitBtn.innerHTML) : '';

  if (submitBtn) {
    submitBtn.dataset.busy = '1';
    submitBtn.disabled = true;
    submitBtn.style.opacity = '0.65';
    submitBtn.style.cursor = 'not-allowed';
    if (submitBtn.tagName === 'INPUT') {
      submitBtn.value = textoProcesando;
    } else {
      submitBtn.innerHTML = textoProcesando;
    }
  }

  try {
    await fn();
  } finally {
    if (submitBtn) {
      delete submitBtn.dataset.busy;
      submitBtn.disabled = false;
      submitBtn.style.opacity = '';
      submitBtn.style.cursor = '';
      if (submitBtn.tagName === 'INPUT') {
        submitBtn.value = textoOriginal;
      } else {
        submitBtn.innerHTML = textoOriginal;
      }
    }
  }
}

function exportarACSV(nombreArchivo, encabezados, filas) {
  const escaparCelda = (val) => {
    const str = String(val ?? '').replace(/\r?\n|\r/g, ' ').trim();
    if (/[;"\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lineas = [
    encabezados.map(escaparCelda).join(';'),
    ...filas.map(fila => fila.map(escaparCelda).join(';'))
  ];

  const contenido = '\uFEFF' + lineas.join('\r\n');
  const blob = new Blob([contenido], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = nombreArchivo;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  liberarObjectUrlSeguro(url);
}

function clearSessionStorage() {
  localStorage.removeItem('jwt_token');
  localStorage.removeItem('user_role');
  localStorage.removeItem('user_id');
  localStorage.removeItem('user_name');
  localStorage.removeItem('user_email');
  localStorage.removeItem('edificio_id');
  localStorage.removeItem('edificio_nombre');
}

function resetToLoginScreen(message = '') {
  detenerKeepAlive();
  clearSessionStorage();
  allRooms = [];
  allUsers = [];
  allVisitas = [];
  allReservas = [];
  manillasDisponiblesCache = [];
  loadedSections.clear();

  const dashboard = document.getElementById('dashboard-screen');
  const loginScreen = document.getElementById('login-screen');
  const sidebar = document.getElementById('main-sidebar');

  if (dashboard) dashboard.classList.add('hidden');
  if (sidebar) {
    sidebar.classList.add('hidden');
    sidebar.style.display = 'none';
  }
  if (loginScreen) loginScreen.classList.remove('hidden');

  toggleAuthView('login');

  const loginError = document.getElementById('login-error');
  if (loginError && message) {
    loginError.innerText = message;
  }
}

async function authFetch(url, options = {}) {
  const token = localStorage.getItem('jwt_token');
  const headers = {
    ...(options.headers || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };

  const res = await fetch(url, { ...options, headers });

  if (res.status === 401 || res.status === 403) {
    let errorMsg = '';
    try {
      const cloned = res.clone();
      const body = await cloned.json();
      errorMsg = String(body.mensaje || body.error || body.message || '').toLowerCase();
    } catch {
      errorMsg = '';
    }

    const tokenExpirado =
      res.status === 401 ||
      errorMsg.includes('token') ||
      errorMsg.includes('expir') ||
      errorMsg.includes('jwt') ||
      errorMsg.includes('invalid') ||
      errorMsg.includes('no autorizado') ||
      errorMsg.includes('unauthorized');

    if (tokenExpirado && !isHandlingSessionExpiry) {
      isHandlingSessionExpiry = true;
      alert('Tu sesión expiró o el token ya no es válido. Inicia sesión nuevamente.');
      resetToLoginScreen('Tu sesión expiró. Por favor inicia sesión de nuevo.');
      setTimeout(() => {
        isHandlingSessionExpiry = false;
      }, 500);
      throw new Error('Sesión expirada');
    }
  }

  return res;
}

function toggleAuthView(view) {
  const loginContainer = document.getElementById('form-login-container');
  const registerContainer = document.getElementById('form-register-container');

  if (view === 'register') {
    if (loginContainer) {
      loginContainer.classList.add('hidden');
      loginContainer.style.display = 'none';
    }
    if (registerContainer) {
      registerContainer.classList.remove('hidden');
      registerContainer.style.display = 'block';
    }
  } else {
    if (registerContainer) {
      registerContainer.classList.add('hidden');
      registerContainer.style.display = 'none';
    }
    if (loginContainer) {
      loginContainer.classList.remove('hidden');
      loginContainer.style.display = 'block';
    }
  }
}

async function registrarNuevoUsuario(event) {
  event.preventDefault();

  await ejecutarConBloqueoBoton(event, 'Registrando...', async () => {
    const nombre = document.getElementById('reg-nombre').value;
    const email = document.getElementById('reg-email').value;
    const password = document.getElementById('reg-password').value;
    const rol = document.getElementById('reg-rol').value;
    const edificio_id = localStorage.getItem('edificio_id') || null;

    try {
      const res = await fetch(`${API_URL}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre,
          email,
          password,
          rol,
          ...(edificio_id ? { edificio_id } : {})
        })
      });

      const data = await res.json();

      if (res.ok) {
        alert('¡Cuenta creada con éxito! Ahora puedes iniciar sesión.');
        document.getElementById('register-form').reset();
        toggleAuthView('login');
      } else {
        document.getElementById('register-error').innerText = data.mensaje || data.error || 'Error al registrarse';
      }
    } catch (err) {
      console.error('Error en registro:', err);
      document.getElementById('register-error').innerText = 'No se pudo conectar con el servidor';
    }
  });
}

const loginFormEl = document.getElementById('login-form');
if (loginFormEl) {
  loginFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();

    await ejecutarConBloqueoBoton(e, 'Conectando con el servidor...', async () => {
      const email = document.getElementById('login-email').value;
      const password = document.getElementById('login-password').value;

      try {
        const res = await fetch(`${API_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });

        const data = await res.json();

        if (res.ok) {
          localStorage.setItem('jwt_token', data.token);

          const rol = data.rol || (data.usuario && data.usuario.rol) || 'propietario';
          localStorage.setItem('user_role', rol.toLowerCase().trim());

          const userId = data.userId || data.id || (data.usuario && (data.usuario.id || data.usuario._id)) || '';
          localStorage.setItem('user_id', userId);

          const userName = data.nombre || (data.usuario && data.usuario.nombre) || email.split('@')[0];
          localStorage.setItem('user_name', userName);

          const userEmail = email.toLowerCase();
          localStorage.setItem('user_email', userEmail);

          const edificioId = data.edificio_id || (data.usuario && data.usuario.edificio_id) || '1';
          const edificioNombre = data.edificio_nombre || (data.usuario && data.usuario.edificio_nombre) || 'Torre Marina Bay';
          localStorage.setItem('edificio_id', String(edificioId));
          localStorage.setItem('edificio_nombre', edificioNombre);

          document.getElementById('login-error').innerText = '';
          loadedSections.clear();
          allVisitas = [];
          allReservas = [];
          showDashboard();
        } else {
          document.getElementById('login-error').innerText = data.mensaje || data.error || 'Error al ingresar';
        }
      } catch (err) {
        document.getElementById('login-error').innerText = 'No se pudo conectar con el servidor';
      }
    });
  });
}

function showDashboard() {
  document.getElementById('login-screen')?.classList.add('hidden');
  document.getElementById('dashboard-screen')?.classList.remove('hidden');
  applyRolePermissions();
  iniciarKeepAlive();
  showHomePortal();
}

function asegurarAccesoPropietarioPortal() {
  const role = (localStorage.getItem('user_role') || 'propietario').toLowerCase().trim();
  const isPropietario = role === 'propietario';
  const portal = document.getElementById('sec-home-portal');
  if (!portal) return;

  const cardProp = document.getElementById('portal-card-propietario-rooms');
  if (cardProp) {
    cardProp.style.display = isPropietario ? '' : 'none';
  }

  const cardHist = document.getElementById('portal-card-propietario-historial');
  if (cardHist) {
    cardHist.style.display = isPropietario ? '' : 'none';
  }
}

function showHomePortal() {
  const sidebar = document.getElementById('main-sidebar');
  if (sidebar) {
    sidebar.classList.add('hidden');
    sidebar.style.display = 'none';
  }

  document.querySelectorAll('.module').forEach(sec => sec.classList.add('hidden'));
  const portal = document.getElementById('sec-home-portal');
  if (portal) portal.classList.remove('hidden');

  asegurarAccesoPropietarioPortal();
}

function showSection(section, forceRefresh = false) {
  const sidebar = document.getElementById('main-sidebar');
  if (sidebar) {
    sidebar.classList.remove('hidden');
    sidebar.style.display = 'block';
  }

  document.querySelectorAll('.module').forEach(sec => sec.classList.add('hidden'));
  const target = document.getElementById(`sec-${section}`);
  if (target) target.classList.remove('hidden');

  const alreadyLoaded = loadedSections.has(section);

  if (section === 'habitaciones') {
    if (!alreadyLoaded || forceRefresh) {
      loadRooms();
    } else {
      renderRoomsTable(allRooms);
    }
  } else if (section === 'clientes') {
    if (!alreadyLoaded || forceRefresh) {
      loadUsers();
    }
  } else if (section === 'reservas') {
    asegurarBarraHerramientasReservas();
    const role = (localStorage.getItem('user_role') || 'propietario').toLowerCase().trim();
    const titleEl = document.getElementById('reservas-module-title');
    const descEl = document.getElementById('reservas-module-desc');
    if (role === 'propietario') {
      if (titleEl) titleEl.innerText = 'Historial de Mis Apartamentos';
      if (descEl) descEl.innerText = 'Consulta las estancias actuales y pasadas de las propiedades asignadas a tu cuenta.';
    } else {
      if (titleEl) titleEl.innerText = 'Gestión de Reservas & Comprobantes';
      if (descEl) descEl.innerText = 'Consulta el historial de estancias y descarga los comprobantes oficiales con control de manillas.';
    }

    if (role === 'propietario' && (!allRooms || allRooms.length === 0)) {
      loadRooms().then(() => {
        if (!alreadyLoaded || forceRefresh) loadHistorialReservas();
        else filtrarHistorialReservas();
      });
    } else if (!alreadyLoaded || forceRefresh) {
      loadHistorialReservas();
    } else {
      filtrarHistorialReservas();
    }
  } else if (section === 'consultas') {
    cargarConsultasGenerales(forceRefresh);
  } else if (section === 'inventario') {
    if (!alreadyLoaded || forceRefresh) {
      cargarInventario();
    }
  } else if (section === 'visitas') {
    asegurarBotonExportarVisitas();
    if (!alreadyLoaded || forceRefresh) {
      cargarVisitasDesdeServidor();
    } else {
      renderTablaVisitas();
    }
  } else if (section === 'reportes') {
    cargarReportesDashboard();
    cargarAuditoriaLogs();
  }
}

function applyRolePermissions() {
  const role = (localStorage.getItem('user_role') || 'propietario').toLowerCase().trim();
  const isAdmin = role === 'admin' || role === 'administrador';
  const isOperador = role === 'recepcionista' || role === 'operador';
  const edificioNombre = localStorage.getItem('edificio_nombre') || 'Torre Marina Bay';

  document.querySelectorAll('.admin-only').forEach(el => {
    el.style.display = isAdmin ? '' : 'none';
  });

  document.querySelectorAll('.operador-only').forEach(el => {
    el.style.display = (isAdmin || isOperador) ? '' : 'none';
  });

  const badgeText = isAdmin
    ? '👑 Administrador'
    : (isOperador ? '🛎️ Recepcionista / Operador' : '🏠 Propietario');
  const badgeColor = isAdmin ? PALETA_PANEL.primario : (isOperador ? PALETA_PANEL.acento : PALETA_PANEL.exito);

  const badge = document.getElementById('user-role-badge');
  if (badge) {
    badge.innerText = badgeText;
    badge.style.background = badgeColor;
  }

  const homeBadge = document.getElementById('home-user-badge');
  if (homeBadge) {
    homeBadge.innerText = badgeText;
    homeBadge.style.background = badgeColor;
  }

  const buildingBadge = document.getElementById('user-building-badge');
  if (buildingBadge) {
    buildingBadge.innerText = `🏢 ${edificioNombre}`;
  }

  const homeBuildingBadge = document.getElementById('home-building-badge');
  if (homeBuildingBadge) {
    homeBuildingBadge.innerText = `🏢 ${edificioNombre}`;
  }

  const sidebarTitle = document.getElementById('sidebar-building-title');
  if (sidebarTitle) {
    sidebarTitle.innerText = `🏢 ${edificioNombre}`;
  }

  const homeTitle = document.getElementById('home-building-title');
  if (homeTitle) {
    homeTitle.innerText = `🏢 ${edificioNombre}`;
  }

  const roomsTitle = document.getElementById('habitaciones-building-title');
  if (roomsTitle) {
    roomsTitle.innerText = `Gestión de Habitaciones - ${edificioNombre}`;
  }

  asegurarAccesoPropietarioPortal();
}

// --- BÚSQUEDA GLOBAL RÁPIDA (CTRL+K) ---

function buscarGlobalmente(terminoRaw) {
  const q = String(terminoRaw || '').trim().toLowerCase();
  if (!q) return [];

  const resultados = [];

  (allRooms || []).forEach(room => {
    const num = String(room.numero || room.room_number || '').trim();
    const prop = [room.nombres_propietario, room.apellidos_propietario].filter(Boolean).join(' ').trim();
    const estado = String(room.estado || room.status || 'Disponible').trim();
    const blob = `apto ${num} ${num} ${prop} ${estado}`.toLowerCase();
    if (blob.includes(q)) {
      resultados.push({
        categoria: 'Apartamento',
        titulo: `Apto ${num || 'S/N'}`,
        subtitulo: `${estado}${prop ? ` · Prop: ${prop}` : ''}`,
        accion: () => {
          if (typeof showSection === 'function') showSection('habitaciones');
        }
      });
    }
  });

  (allReservas || []).forEach(res => {
    const est = String(res.estado || '').toLowerCase();
    if (est === 'cancelada') return;

    const titular = String(res.cliente_nombre || res.huesped_nombre || '').trim();
    const doc = String(res.cliente_documento || res.documento || '').trim();
    const apto = String(res.habitacion_numero || '').trim();
    const boleta = String(res.codigo_boleta || res.boleta || res.folio || res.id || '').trim();
    const manillaTitular = String(res.manilla_titular || '').trim();

    const acompCoincide = Array.isArray(res.huespedes_detalle) && res.huespedes_detalle.some(a => {
      const aNom = String(a.nombre || a.nombre_completo || '').toLowerCase();
      const aDoc = String(a.documento || a.numero_documento || '').toLowerCase();
      const aMan = String(a.codigo_manilla || a.manilla || '').toLowerCase();
      return aNom.includes(q) || aDoc.includes(q) || aMan.includes(q);
    });

    const blob = `${titular} ${doc} apto ${apto} ${apto} boleta ${boleta} ${manillaTitular}`.toLowerCase();
    if (blob.includes(q) || acompCoincide) {
      resultados.push({
        categoria: 'Reserva / Huésped',
        titulo: titular || `Reserva #${res.id || ''}`,
        subtitulo: `Apto ${apto || '—'}${doc ? ` · Doc: ${doc}` : ''}${boleta ? ` · Folio/Boleta: ${boleta}` : ''}`,
        accion: () => {
          if (typeof abrirModalGestionAcompanantes === 'function' && res.id) {
            abrirModalGestionAcompanantes(res.id, apto);
          } else if (typeof showSection === 'function') {
            showSection('reservas');
          }
        }
      });
    }
  });

  (inventarioManillasCache || []).forEach(m => {
    const cod = String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim();
    const asig = (asignacionesManillasMap instanceof Map && typeof normalizarCodigoManilla === 'function')
      ? asignacionesManillasMap.get(normalizarCodigoManilla(cod))
      : null;
    const est = obtenerClasificacionManilla(m, asig).etiqueta;
    const blob = `manilla ${cod} ${cod} ${est} ${asig?.persona || ''} ${asig?.documento || ''} ${asig?.apartamento || ''}`.toLowerCase();
    if (blob.includes(q)) {
      resultados.push({
        categoria: 'Manilla',
        titulo: `Manilla #${cod}`,
        subtitulo: asig
          ? `${est} · ${asig.persona} (Apto ${asig.apartamento})`
          : `${est}`,
        accion: () => {
          if (typeof showSection === 'function') showSection('consultas');
          const inp = document.getElementById('cons-filtro-manilla-texto');
          if (inp) {
            inp.value = cod;
            if (typeof filtrarConsultaManillas === 'function') filtrarConsultaManillas();
          }
        }
      });
    }
  });

  return resultados.slice(0, 15);
}

function abrirBusquedaGlobalRapida() {
  let modal = document.getElementById('modal-busqueda-global');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'modal-busqueda-global';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.55);z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding-top:70px;';
    modal.innerHTML = `
      <div style="background:#fff;width:92%;max-width:560px;border-radius:12px;padding:16px;box-shadow:0 20px 40px rgba(0,0,0,0.25);">
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px;">
          <input id="global-search-input" type="text" placeholder="Buscar apto, documento, nombre, manilla o boleta..."
            style="flex:1;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;" />
          <button id="global-search-close" type="button"
            style="padding:9px 12px;border:none;background:#e2e8f0;color:#0f172a;border-radius:8px;cursor:pointer;font-weight:600;">ESC</button>
        </div>
        <div id="global-search-results" style="max-height:340px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;"></div>
      </div>
    `;
    document.body.appendChild(modal);

    const input = modal.querySelector('#global-search-input');
    const closeBtn = modal.querySelector('#global-search-close');
    const resultsBox = modal.querySelector('#global-search-results');

    const cerrar = () => { modal.style.display = 'none'; };
    closeBtn.addEventListener('click', cerrar);
    modal.addEventListener('click', e => { if (e.target === modal) cerrar(); });

    input.addEventListener('input', () => {
      const items = buscarGlobalmente(input.value);
      if (!input.value.trim()) {
        resultsBox.innerHTML = `<div style="padding:10px;color:#64748b;font-size:13px;">Escribe un número de apto, cédula, nombre, manilla o boleta.</div>`;
        return;
      }
      if (!items.length) {
        resultsBox.innerHTML = `<div style="padding:10px;color:#64748b;font-size:13px;">Sin coincidencias para "${escapeHtml(input.value)}".</div>`;
        return;
      }
      resultsBox.innerHTML = items.map((it, idx) => `
        <button type="button" data-idx="${idx}"
          style="text-align:left;padding:10px 12px;border:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;cursor:pointer;">
          <div style="font-size:11px;font-weight:700;color:#0369a1;text-transform:uppercase;">${escapeHtml(it.categoria)}</div>
          <div style="font-size:13.5px;font-weight:700;color:#0f172a;">${escapeHtml(it.titulo)}</div>
          <div style="font-size:12px;color:#475569;">${escapeHtml(it.subtitulo)}</div>
        </button>
      `).join('');

      resultsBox.querySelectorAll('button[data-idx]').forEach(btn => {
        btn.addEventListener('click', () => {
          const elegido = items[Number(btn.dataset.idx)];
          cerrar();
          if (elegido?.accion) elegido.accion();
        });
      });
    });
  }

  modal.style.display = 'flex';
  const input = document.getElementById('global-search-input');
  if (input) {
    input.value = '';
    input.dispatchEvent(new Event('input'));
    setTimeout(() => input.focus(), 20);
  }
}

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
    e.preventDefault();
    abrirBusquedaGlobalRapida();
  } else if (e.key === 'Escape') {
    const modal = document.getElementById('modal-busqueda-global');
    if (modal && modal.style.display !== 'none') modal.style.display = 'none';
  }
});

// --- CICLO DE VIDA Y REPOSICIÓN DE MANILLAS (NO REUTILIZABLES) ---

const STORAGE_KEY_REPOSICIONES_MANILLAS = 'reposiciones_manillas_v1';

function guardarReposicionManillaLocal(registro) {
  try {
    const actuales = JSON.parse(localStorage.getItem(STORAGE_KEY_REPOSICIONES_MANILLAS) || '[]');
    const lista = Array.isArray(actuales) ? actuales : [];
    lista.unshift({
      ...registro,
      edificio_id: localStorage.getItem('edificio_id') || null,
      fecha: new Date().toISOString()
    });
    localStorage.setItem(STORAGE_KEY_REPOSICIONES_MANILLAS, JSON.stringify(lista));
  } catch {
    // Ignorar errores de almacenamiento local
  }
}

function esManillaMarcadaComoUsadaOPerdida(manillaObj, asignacionObj = null) {
  if (!manillaObj && !asignacionObj) return false;
  if (manillaObj) {
    const est = String(manillaObj.estado || '').trim().toLowerCase();
    if (['perdida', 'extraviada', 'usada', 'no_disponible', 'bloqueada'].includes(est)) {
      return true;
    }
    if (manillaObj.fue_usada === true || manillaObj.usada === true || manillaObj.reutilizable === false) {
      return true;
    }
  }
  return false;
}

function obtenerClasificacionManilla(manillaObj, asignacionObj = null) {
  const estRaw = String(manillaObj?.estado || 'libre').trim().toLowerCase();
  const marcadaNoDisp = esManillaMarcadaComoUsadaOPerdida(manillaObj, asignacionObj);

  if (estRaw === 'perdida' || estRaw === 'extraviada') {
    return {
      clave: 'perdida',
      etiqueta: 'Perdida (No reusable)',
      disponible: false,
      badgeClass: 'manilla-badge manilla-asignada',
      estiloExtra: 'background:#fee2e2; color:#b91c1c;'
    };
  }

  if (estRaw === 'usada' || estRaw === 'no_disponible' || estRaw === 'bloqueada' || (marcadaNoDisp && !asignacionObj)) {
    return {
      clave: 'usada',
      etiqueta: 'Usada (No reusable)',
      disponible: false,
      badgeClass: 'manilla-badge manilla-asignada',
      estiloExtra: 'background:#fef3c7; color:#b45309;'
    };
  }

  if (estRaw === 'asignada' || estRaw === 'ocupada' || Boolean(asignacionObj)) {
    return {
      clave: 'asignada',
      etiqueta: 'Asignada',
      disponible: false,
      badgeClass: 'manilla-badge manilla-asignada',
      estiloExtra: ''
    };
  }

  return {
    clave: 'libre',
    etiqueta: 'Libre',
    disponible: true,
    badgeClass: 'manilla-badge manilla-libre',
    estiloExtra: ''
  };
}

function esManillaDisponibleParaReposicion(codigo) {
  const codNorm = normalizarCodigoManilla(codigo);
  if (!codNorm) return false;

  const asig = asignacionesManillasMap instanceof Map ? asignacionesManillasMap.get(codNorm) : null;
  if (asig) return false;

  if (Array.isArray(inventarioManillasCache) && inventarioManillasCache.length > 0) {
    const encontrada = inventarioManillasCache.find(m => {
      const mCod = String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim();
      return normalizarCodigoManilla(mCod) === codNorm;
    });
    if (encontrada) {
      return obtenerClasificacionManilla(encontrada, asig).disponible;
    }
  }

  return true;
}

async function reponerManillaPerdida(manillaAnteriorInicial = '', contexto = {}) {
  const anteriorRaw = String(
    manillaAnteriorInicial ||
    prompt('Código de la manilla perdida / extraviada:') ||
    ''
  ).trim();
  if (!anteriorRaw) return { ok: false, cancelado: true };

  const nuevaRaw = String(
    prompt(`Manilla perdida: #${anteriorRaw}\nIngresa el código de la NUEVA manilla (debe estar Libre y sin uso previo):`) ||
    ''
  ).trim();
  if (!nuevaRaw) return { ok: false, cancelado: true };

  const normAnt = normalizarCodigoManilla(anteriorRaw);
  const normNueva = normalizarCodigoManilla(nuevaRaw);

  if (normAnt === normNueva) {
    alert('La nueva manilla debe tener un código diferente al de la manilla perdida.');
    return { ok: false, error: 'Mismo código' };
  }

  if (!esManillaDisponibleParaReposicion(nuevaRaw)) {
    alert(`La manilla #${nuevaRaw} no está disponible (ya fue asignada, usada o marcada como perdida).`);
    return { ok: false, error: 'Manilla no disponible' };
  }

  const motivo = (prompt('Motivo de reposición (opcional):', 'Manilla perdida / extraviada') ?? 'Manilla perdida / extraviada').trim();

  const payload = {
    manilla_perdida: anteriorRaw,
    estado_manilla_perdida: 'perdida',
    reutilizable_manilla_perdida: false,
    manilla_nueva: nuevaRaw,
    estado_manilla_nueva: 'asignada',
    motivo: motivo || 'Manilla perdida / extraviada',
    reserva_id: contexto.reservaId || null,
    apartamento: contexto.apartamento || null,
    edificio_id: localStorage.getItem('edificio_id') || null
  };

  let apiOk = false;
  if (typeof authFetch === 'function' && typeof API_URL === 'string') {
    try {
      const resp = await authFetch(`${API_URL}/inventario/manillas/reponer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      apiOk = resp.ok;
    } catch {
      apiOk = false;
    }
  }

  // Marcar la manilla anterior como PERDIDA / NO REUTILIZABLE y la nueva como ASIGNADA
  const actualizarListaManillas = (lista) => {
    if (!Array.isArray(lista)) return lista;
    let existeNueva = false;
    const mapeada = lista.map(m => {
      const cod = String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim();
      const norm = normalizarCodigoManilla(cod);
      if (norm === normAnt) {
        return {
          ...m,
          estado: 'perdida',
          fue_usada: true,
          usada: true,
          reutilizable: false,
          motivo_reposicion: payload.motivo
        };
      }
      if (norm === normNueva) {
        existeNueva = true;
        return {
          ...m,
          estado: 'asignada',
          fue_usada: true,
          usada: true,
          reutilizable: false
        };
      }
      return m;
    });

    if (!existeNueva) {
      mapeada.push({
        codigo_manilla: nuevaRaw,
        estado: 'asignada',
        fue_usada: true,
        usada: true,
        reutilizable: false
      });
    }
    return mapeada;
  };

  inventarioManillasCache = actualizarListaManillas(inventarioManillasCache);
  manillasDetalleCache = inventarioManillasCache;

  // Actualizar reserva si tenía asignada la manilla anterior
  (allReservas || []).forEach(res => {
    if (String(res.manilla_titular || '').trim().toLowerCase() === normAnt) {
      res.manilla_titular = nuevaRaw;
    }
    if (Array.isArray(res.huespedes_detalle)) {
      res.huespedes_detalle.forEach(h => {
        const codH = String(h.codigo_manilla || h.manilla || '').trim();
        if (codH.toLowerCase() === normAnt) {
          if ('codigo_manilla' in h) h.codigo_manilla = nuevaRaw;
          if ('manilla' in h) h.manilla = nuevaRaw;
        }
      });
    }
  });

  // Mover la asignación en el mapa de la manilla perdida a la nueva (sin liberar la anterior)
  if (asignacionesManillasMap instanceof Map) {
    const infoPrev = asignacionesManillasMap.get(normAnt);
    asignacionesManillasMap.delete(normAnt);
    if (infoPrev) {
      asignacionesManillasMap.set(normNueva, {
        ...infoPrev,
        codigo: nuevaRaw
      });
    }
  }

  manillasDisponiblesCache = manillasDisponiblesCache.filter(c => {
    const n = normalizarCodigoManilla(c);
    return n !== normAnt && n !== normNueva;
  });

  guardarReposicionManillaLocal(payload);

  if (typeof filtrarTablaManillas === 'function') filtrarTablaManillas();
  if (typeof filtrarConsultaManillas === 'function') filtrarConsultaManillas();
  if (typeof renderConsultasGenerales === 'function') renderConsultasGenerales();

  alert(`Reposición completada: manilla #${anteriorRaw} queda marcada como PERDIDA (no reusable) y manilla #${nuevaRaw} queda ASIGNADA.`);
  return { ok: true, apiOk, payload };
}

// --- MENÚ DE ALERTAS DE CHECK-OUT (VENCIDOS / HOY / PRÓXIMOS) ---
let tabMenuCheckOutActual = 'todos';

function obtenerItemsAlertaCheckOut() {
  const hoy = obtenerFechaLocalISO();
  const items = [];
  const vistos = new Set();

  (allRooms || []).forEach(room => {
    const roomId = String(room.id ?? room._id ?? '').trim();
    const numApto = String(room.numero || room.room_number || 'S/N').trim();
    const estadoRaw = String(room.estado || room.status || '').trim();
    const estadoLower = estadoRaw.toLowerCase();
    const reserva = obtenerReservaActivaParaHabitacion(room);

    const fSalidaRaw = reserva?.fecha_salida || room.fecha_salida || room.fecha_fin || '';
    const fSalida = fSalidaRaw ? String(fSalidaRaw).split('T')[0] : '';

    const tieneOcupacionOReserva =
      estadoLower === 'ocupada' ||
      estadoLower.includes('reservado') ||
      estadoLower.includes('por llegar') ||
      Boolean(reserva);

    if (!tieneOcupacionOReserva && !fSalida) return;

    let categoria = 'proximos';
    if (fSalida && fSalida < hoy) {
      categoria = 'vencidos';
    } else if (fSalida && fSalida === hoy) {
      categoria = 'hoy';
    } else if (!fSalida && estadoLower === 'ocupada') {
      categoria = 'hoy';
    }

    const titular =
      reserva?.cliente_nombre ||
      reserva?.huesped_nombre ||
      room.proximo_huesped ||
      'Sin titular registrado';

    const clave = `${roomId || numApto}-${reserva?.id || ''}-${fSalida}`;
    if (vistos.has(clave)) return;
    vistos.add(clave);

    items.push({
      roomId,
      reservaId: reserva?.id || '',
      numeroApto,
      titular,
      estado: estadoRaw || (reserva?.estado || 'Activa'),
      fechaSalida: fSalida || 'Sin fecha',
      categoria,
      puedeCheckOut: Boolean(roomId) && (estadoLower === 'ocupada' || Boolean(reserva))
    });
  });

  (allReservas || []).forEach(res => {
    const est = String(res.estado || '').toLowerCase();
    if (est === 'cancelada' || est === 'finalizada') return;

    const roomId = String(res.habitacion_id ?? '').trim();
    const numApto = String(res.habitacion_numero || roomId || 'S/N').trim();
    const fSalida = res.fecha_salida ? String(res.fecha_salida).split('T')[0] : '';
    const clave = `${roomId || numApto}-${res.id || ''}-${fSalida}`;
    if (vistos.has(clave)) return;
    vistos.add(clave);

    let categoria = 'proximos';
    if (fSalida && fSalida < hoy) categoria = 'vencidos';
    else if (fSalida && fSalida === hoy) categoria = 'hoy';

    items.push({
      roomId,
      reservaId: res.id || '',
      numeroApto,
      titular: res.cliente_nombre || res.huesped_nombre || 'Sin titular registrado',
      estado: res.estado || 'Activa',
      fechaSalida: fSalida || 'Sin fecha',
      categoria,
      puedeCheckOut: Boolean(roomId)
    });
  });

  return items;
}

function actualizarBadgeCheckOuts() {
  const badge = document.getElementById('badge-checkout-alertas');
  if (!badge) return;
  const items = obtenerItemsAlertaCheckOut();
  const urgentes = items.filter(i => i.categoria === 'vencidos' || i.categoria === 'hoy').length;
  badge.innerText = String(urgentes);
}

function cambiarTabMenuCheckOut(tab = 'todos') {
  tabMenuCheckOutActual = tab;

  const estilosActivos = {
    todos: 'background:#0284c7; color:#fff;',
    vencidos: 'background:#dc2626; color:#fff;',
    hoy: 'background:#d97706; color:#fff;',
    proximos: 'background:#0369a1; color:#fff;'
  };
  const estilosInactivos = {
    todos: 'background:#e2e8f0; color:#334155;',
    vencidos: 'background:#fee2e2; color:#b91c1c;',
    hoy: 'background:#fef3c7; color:#b45309;',
    proximos: 'background:#e0f2fe; color:#0369a1;'
  };

  document.querySelectorAll('#checkout-menu-tabs button[data-tab-checkout]').forEach(btn => {
    const t = btn.getAttribute('data-tab-checkout');
    const baseStyle = 'padding:7px 13px; border:none; border-radius:8px; font-weight:700; font-size:12px; cursor:pointer;';
    btn.style.cssText = baseStyle + (t === tab ? (estilosActivos[t] || estilosActivos.todos) : (estilosInactivos[t] || estilosInactivos.todos));
  });

  renderListaMenuCheckOut();
}

function renderListaMenuCheckOut() {
  const listaEl = document.getElementById('checkout-menu-lista');
  if (!listaEl) return;

  const todos = obtenerItemsAlertaCheckOut();
  const filtrados = tabMenuCheckOutActual === 'todos'
    ? todos
    : todos.filter(i => i.categoria === tabMenuCheckOutActual);

  if (!filtrados.length) {
    const mensajeVacio = todos.length === 0
      ? 'No hay apartamentos ocupados ni reservas/check-outs pendientes en este momento.'
      : `No hay check-outs en la categoría "${tabMenuCheckOutActual}".`;

    listaEl.innerHTML = `
      <div style="padding:18px; border:1px dashed #cbd5e1; border-radius:10px; background:#f8fafc; color:#475569; text-align:center; font-size:13px;">
        ${escapeHtml(mensajeVacio)}
      </div>
    `;
    return;
  }

  const etiquetaCat = {
    vencidos: { texto: '🚨 Vencido', bg: '#fee2e2', color: '#b91c1c' },
    hoy: { texto: '🛫 Hoy', bg: '#fef3c7', color: '#b45309' },
    proximos: { texto: '⏳ Próximo', bg: '#e0f2fe', color: '#0369a1' }
  };

  listaEl.innerHTML = filtrados.map(item => {
    const meta = etiquetaCat[item.categoria] || etiquetaCat.proximos;
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; padding:11px 14px; border:1px solid #e2e8f0; border-radius:10px; background:#ffffff;">
        <div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="color:#0f172a; font-size:14px;">Apto ${escapeHtml(item.numeroApto)}</strong>
            <span style="background:${meta.bg}; color:${meta.color}; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:700;">${meta.texto}</span>
            <span style="color:#64748b; font-size:12px;">Salida: <strong>${escapeHtml(item.fechaSalida)}</strong></span>
          </div>
          <div style="color:#475569; font-size:12.5px; margin-top:3px;">
            Titular: <strong>${escapeHtml(item.titular)}</strong> · Estado: ${escapeHtml(item.estado)}
          </div>
        </div>
        <div style="display:flex; gap:8px; align-items:center;">
          ${item.puedeCheckOut ? `
            <button type="button" onclick="cerrarMenuAlertasCheckOut(); realizarCheckOut('${escapeJs(item.roomId)}');"
              style="background:#dc2626; color:#fff; border:none; padding:7px 12px; border-radius:8px; cursor:pointer; font-weight:700; font-size:12px;">
              Check-Out
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

async function abrirMenuAlertasCheckOut() {
  const modal = document.getElementById('modal-menu-checkout');
  if (!modal) return;

  const hoy = obtenerFechaLocalISO();
  setElementText('checkout-menu-fecha-ref', `Fecha de referencia: ${hoy}`);

  const edificioId = localStorage.getItem('edificio_id');
  const qp = new URLSearchParams({ limit: '500' });
  if (edificioId) qp.set('edificio_id', edificioId);

  const fetches = [];
  if (!allRooms || !allRooms.length) {
    fetches.push(
      authFetch(`${API_URL}/habitaciones?${qp}&_=${Date.now()}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : []))
        .then(d => {
          const rooms = Array.isArray(d) ? d : (d?.habitaciones || d?.data || []);
          allRooms = edificioId ? rooms.filter(rm => String(rm.edificio_id ?? '') === String(edificioId)) : rooms;
        })
        .catch(() => {})
    );
  }
  if (!allReservas || !allReservas.length) {
    fetches.push(
      authFetch(`${API_URL}/reservas?limit=300&_=${Date.now()}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : []))
        .then(d => {
          allReservas = Array.isArray(d) ? d : (d?.data || d?.reservas || []);
        })
        .catch(() => {})
    );
  }

  if (fetches.length) {
    await Promise.allSettled(fetches);
  }

  actualizarBadgeCheckOuts();
  cambiarTabMenuCheckOut(tabMenuCheckOutActual || 'todos');

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}

function cerrarMenuAlertasCheckOut() {
  const modal = document.getElementById('modal-menu-checkout');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.style.display = 'none';
}

// --- MÓDULO DE CONSULTAS GENERALES ---

async function cargarConsultasGenerales(forceRefresh = false) {
  const edificioId = localStorage.getItem('edificio_id');
  const tManillas = document.getElementById('lista-manillas-consulta');
  const tOcupacion = document.getElementById('tabla-consultas-ocupacion');
  if (tManillas) tManillas.innerHTML = `<tr><td colspan="4" style="text-align:center;padding:15px;">Cargando manillas...</td></tr>`;
  if (tOcupacion) tOcupacion.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:15px;">Cargando ocupación...</td></tr>`;

  const qp = new URLSearchParams({ limit: '500' });
  if (edificioId) qp.set('edificio_id', edificioId);

  const tasks = [];
  if (forceRefresh || !allRooms?.length) {
    tasks.push(authFetch(`${API_URL}/habitaciones?${qp}&_=${Date.now()}`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : []).then(d => {
        const rooms = Array.isArray(d) ? d : (d?.habitaciones || d?.data || []);
        allRooms = edificioId ? rooms.filter(rm => String(rm.edificio_id ?? '') === String(edificioId)) : rooms;
      }).catch(() => {}));
  }
  if (forceRefresh || !allReservas?.length) {
    tasks.push(authFetch(`${API_URL}/reservas?limit=300&_=${Date.now()}`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : []).then(d => {
        allReservas = Array.isArray(d) ? d : (d?.data || d?.reservas || []);
      }).catch(() => {}));
  }
  if (forceRefresh || !inventarioManillasCache?.length) {
    tasks.push(authFetch(`${API_URL}/inventario/manillas?_=${Date.now()}`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : []).then(d => {
        if (Array.isArray(d)) inventarioManillasCache = manillasDetalleCache = d;
      }).catch(() => {}));
  }

  await Promise.allSettled(tasks);
  if (inventarioManillasCache?.length && typeof construirMapaAsignacionesManillas === 'function') {
    asignacionesManillasMap = await construirMapaAsignacionesManillas(inventarioManillasCache).catch(() => asignacionesManillasMap);
  }

  actualizarBadgeCheckOuts();
  loadedSections.add('consultas');
  renderConsultasGenerales();
}

function setFiltroRapidoConsultas(tipo) { filtroRapidoConsultas = tipo || 'todos'; renderConsultasGenerales(); }

function limpiarFiltrosConsultaManillas() {
  ['cons-filtro-manilla-texto', 'cons-filtro-manilla-desde', 'cons-filtro-manilla-hasta',
   'cons-filtro-manilla-fecha-desde', 'cons-filtro-manilla-fecha-hasta'].forEach(id => setElementValue(id, ''));
  setElementValue('cons-filtro-manilla-estado', 'todas');
  filtrarConsultaManillas();
}

function limpiarFiltrosConsultas() {
  filtroRapidoConsultas = 'todos';
  ['cons-buscar-texto', 'cons-filtro-huespedes', 'cons-fecha-desde', 'cons-fecha-hasta', 'cons-buscar-ocupacion']
    .forEach(id => setElementValue(id, ''));
  setElementValue('cons-filtro-estado', 'todos');
  setElementValue('cons-filtro-ocupacion', 'todos');
  limpiarFiltrosConsultaManillas();
  renderConsultasGenerales();
}

function obtenerReservaActivaParaHabitacion(room) {
  const rId = String(room.id ?? room._id ?? '');
  const rNum = String(room.numero || room.room_number || '').trim().toLowerCase();
  return (allReservas || []).find(res => {
    const est = String(res.estado || '').toLowerCase();
    if (est === 'cancelada' || est === 'finalizada') return false;
    return (rId && res.habitacion_id && String(res.habitacion_id) === rId) ||
           (rNum && res.habitacion_numero && String(res.habitacion_numero).trim().toLowerCase() === rNum);
  }) || null;
}

function obtenerManillasAsignadasHabitacion(room, reservaActiva) {
  const codigos = new Set();
  if (reservaActiva?.manilla_titular) codigos.add(String(reservaActiva.manilla_titular).trim());
  (reservaActiva?.huespedes_detalle || []).forEach(a => {
    const m = a.codigo_manilla || a.manilla;
    if (m) codigos.add(String(m).trim());
  });
  if (!codigos.size && asignacionesManillasMap instanceof Map) {
    const num = String(room.numero || room.room_number || '').trim().toLowerCase();
    asignacionesManillasMap.forEach((info, cod) => {
      if (num && String(info.apartamento || '').trim().toLowerCase() === num) codigos.add(String(cod).trim());
    });
  }
  return Array.from(codigos).filter(Boolean);
}

function hayCruceFechas(entradaA, salidaA, desdeFiltro, hastaFiltro) {
  if (!desdeFiltro && !hastaFiltro) return true;
  const fIni = entradaA ? String(entradaA).split('T')[0] : '';
  const fFin = salidaA ? String(salidaA).split('T')[0] : '';
  if (!fIni && !fFin) return false;
  return (fIni || fFin) <= (hastaFiltro || '9999-12-31') && (fFin || fIni) >= (desdeFiltro || '0000-01-01');
}

function obtenerFechaLocalISO(fecha = new Date()) {
  const dObj = fecha instanceof Date ? fecha : new Date(fecha);
  if (Number.isNaN(dObj.getTime())) return '';
  const y = dObj.getFullYear();
  const m = String(dObj.getMonth() + 1).padStart(2, '0');
  const d = String(dObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function renderConsultasGenerales() {
  const sugBox = document.getElementById('consultas-sugerencias-box');
  const hoy = obtenerFechaLocalISO();

  const enriquecidas = (allRooms || []).map(room => {
    const estadoRaw = String(room.estado || room.status || 'Disponible').trim();
    const estadoLower = estadoRaw.toLowerCase();
    const reserva = obtenerReservaActivaParaHabitacion(room);
    const capMax = obtenerCapacidadSugeridaHabitacion(room);
    const ocupActual = obtenerOcupantesActualesHabitacion(room);
    return {
      room,
      numero: String(room.numero || room.room_number || 'S/N'),
      estadoRaw, estadoLower, reserva, capMax, ocupActual,
      titular: reserva?.cliente_nombre || reserva?.huesped_nombre || room.proximo_huesped || '',
      propietario: [room.nombres_propietario, room.apellidos_propietario].filter(Boolean).join(' ').trim(),
      fSalida: reserva?.fecha_salida || room.fecha_salida || room.fecha_fin || ''
    };
  });

  const operativas = enriquecidas.filter(
    x => !x.estadoLower.includes('mantenimiento') && !x.estadoLower.includes('bloquead')
  );
  const totalOperativas = operativas.length;
  const ocupadas = enriquecidas.filter(x => x.estadoLower === 'ocupada').length;
  const libres = enriquecidas.filter(x => x.estadoLower === 'disponible').length;
  const reservadas = enriquecidas.filter(x => x.estadoLower.includes('reservado') || x.estadoLower.includes('por llegar')).length;
  const huespedes = enriquecidas.reduce((s, x) => s + x.ocupActual, 0);
  const alertas = enriquecidas.filter(x => x.ocupActual > x.capMax).length;

  setElementText(
    'cons-kpi-ocupacion',
    `${totalOperativas ? Math.round((ocupadas / totalOperativas) * 100) : 0}% (${ocupadas}/${totalOperativas})`
  );
  setElementText('cons-kpi-disponibles', libres);
  setElementText('cons-kpi-reservados', reservadas);
  setElementText('cons-kpi-huespedes', huespedes);
  setElementText('cons-kpi-alertas-cupo', alertas);

  if (sugBox) {
    const tips = [];
    const aptosLibres = enriquecidas.filter(x => x.estadoLower === 'disponible').slice(0, 4);
    if (aptosLibres.length) tips.push(`✅ <strong>Aptos disponibles:</strong> ${aptosLibres.map(a => `Apto ${escapeHtml(a.numero)} (${a.capMax} pax)`).join(' · ')}`);
    const manillasLibres = (inventarioManillasCache || [])
      .filter(m => {
        const cod = String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim();
        const asig = asignacionesManillasMap instanceof Map ? asignacionesManillasMap.get(normalizarCodigoManilla(cod)) : null;
        return obtenerClasificacionManilla(m, asig).disponible;
      })
      .map(m => String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim()).filter(Boolean)
      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).slice(0, 6);
    if (manillasLibres.length) tips.push(`📿 <strong>Manillas libres:</strong> ${manillasLibres.map(c => `#${escapeHtml(c)}`).join(', ')}`);
    if (alertas) tips.push(`⚠️ <strong>Cupo excedido:</strong> ${enriquecidas.filter(x => x.ocupActual > x.capMax).map(x => `Apto ${escapeHtml(x.numero)} (${x.ocupActual}/${x.capMax})`).join(', ')}`);
    const salidasHoy = enriquecidas.filter(x => String(x.fSalida).split('T')[0] === hoy).length;
    if (salidasHoy) tips.push(`🛫 <strong>Salidas hoy:</strong> ${salidasHoy}`);
    sugBox.innerHTML = tips.length
      ? tips.map(t => `<div style="padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:12.5px;margin-bottom:6px;">${t}</div>`).join('')
      : '<div style="padding:8px 12px;color:#64748b;">Sin alertas destacadas.</div>';
  }

  filtrarConsultaManillas();
  renderResumenOcupacionConsultas(enriquecidas);
}

function filtrarConsultaManillas() {
  const tbody = document.getElementById('lista-manillas-consulta');
  const contador = document.getElementById('cons-manillas-contador');
  if (!tbody) return;

  const base = Array.isArray(inventarioManillasCache) ? inventarioManillasCache : [];
  const texto = (document.getElementById('cons-filtro-manilla-texto')?.value || '').trim().toLowerCase();
  const desde = parseInt(document.getElementById('cons-filtro-manilla-desde')?.value || '', 10);
  const hasta = parseInt(document.getElementById('cons-filtro-manilla-hasta')?.value || '', 10);
  const fDesde = document.getElementById('cons-filtro-manilla-fecha-desde')?.value || '';
  const fHasta = document.getElementById('cons-filtro-manilla-fecha-hasta')?.value || '';
  const estSel = (document.getElementById('cons-filtro-manilla-estado')?.value || 'todas').toLowerCase();

  const items = base.filter(m => {
    const cod = String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim();
    const num = parseInt(cod, 10);
    const asig = asignacionesManillasMap instanceof Map ? asignacionesManillasMap.get(normalizarCodigoManilla(cod)) : null;
    const clasif = obtenerClasificacionManilla(m, asig);

    if (estSel === 'libre' && !clasif.disponible) return false;
    if (estSel === 'asignada' && clasif.disponible) return false;
    if (estSel === 'perdida' && clasif.clave !== 'perdida') return false;
    if (estSel === 'usada' && clasif.clave !== 'usada') return false;

    if (!Number.isNaN(desde) && (Number.isNaN(num) || num < desde)) return false;
    if (!Number.isNaN(hasta) && (Number.isNaN(num) || num > hasta)) return false;
    const fecha = asig?.fechaReferencia || extraerFechaManillaIso(m);
    if (fDesde && (!fecha || fecha < fDesde)) return false;
    if (fHasta && (!fecha || fecha > fHasta)) return false;
    if (texto && ![cod, clasif.etiqueta, asig?.persona, asig?.documento, asig?.apartamento].some(v => String(v || '').toLowerCase().includes(texto))) return false;
    return true;
  });

  if (contador) contador.textContent = `Mostrando ${items.length} de ${base.length} manillas`;
  if (!items.length) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;padding:15px;color:#64748b;">No hay manillas que coincidan.</td></tr>`;
    return;
  }

  tbody.innerHTML = items.map(m => {
    const cod = String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '—').trim();
    const asig = asignacionesManillasMap instanceof Map ? asignacionesManillasMap.get(normalizarCodigoManilla(cod)) : null;
    const clasif = obtenerClasificacionManilla(m, asig);
    const estiloBadge = clasif.estiloExtra ? `style="${clasif.estiloExtra}"` : '';

    return `<tr>
      <td><strong>#${escapeHtml(cod)}</strong></td>
      <td><span class="${clasif.badgeClass}" ${estiloBadge}>${escapeHtml(clasif.etiqueta)}</span></td>
      <td>${asig ? `<strong>${escapeHtml(asig.persona)}</strong> <small>(${escapeHtml(asig.rol)})</small><br><small style="color:#64748b;">Doc: ${escapeHtml(asig.documento)} · Apto ${escapeHtml(asig.apartamento)}</small>` : `<span style="color:#64748b;">${clasif.disponible ? 'Sin asignar' : 'No reutilizable'}</span>`}</td>
      <td><small>${escapeHtml(asig?.rangoFechas || extraerFechaManillaIso(m) || '—')}</small></td>
    </tr>`;
  }).join('');
}

function renderResumenOcupacionConsultas(datos = null) {
  const tbody = document.getElementById('tabla-consultas-ocupacion');
  if (!tbody) return;
  const base = Array.isArray(datos) ? datos : (allRooms || []).map(room => ({
    room,
    numero: String(room.numero || room.room_number || 'S/N'),
    estadoRaw: String(room.estado || room.status || 'Disponible').trim(),
    estadoLower: String(room.estado || room.status || 'Disponible').trim().toLowerCase(),
    capMax: obtenerCapacidadSugeridaHabitacion(room),
    ocupActual: obtenerOcupantesActualesHabitacion(room),
    titular: obtenerReservaActivaParaHabitacion(room)?.cliente_nombre || room.proximo_huesped || '',
    propietario: [room.nombres_propietario, room.apellidos_propietario].filter(Boolean).join(' ').trim()
  }));

  const texto = (document.getElementById('cons-buscar-ocupacion')?.value || '').trim().toLowerCase();
  const filtro = (document.getElementById('cons-filtro-ocupacion')?.value || 'todos').toLowerCase();

  const items = base.filter(x => {
    const supera = x.ocupActual > x.capMax;
    if (filtro === 'excedido' && !supera) return false;
    if (filtro === 'ocupada' && x.estadoLower !== 'ocupada') return false;
    if (filtro === 'disponible' && x.estadoLower !== 'disponible') return false;
    if (filtro === 'reservado' && !(x.estadoLower.includes('reservado') || x.estadoLower.includes('por llegar'))) return false;
    return !texto || `${x.numero} ${x.propietario} ${x.titular} ${x.estadoRaw}`.toLowerCase().includes(texto);
  });

  if (!items.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:15px;color:#64748b;">No hay apartamentos que coincidan.</td></tr>`;
    return;
  }

  tbody.innerHTML = items.map(x => {
    const supera = x.ocupActual > x.capMax;
    const color = supera ? '#dc2626' : (x.estadoLower === 'disponible' ? '#059669' : '#0f294a');
    return `<tr>
      <td><strong>Apto ${escapeHtml(x.numero)}</strong></td>
      <td>${escapeHtml(x.propietario || 'Administración')}</td>
      <td><span style="font-weight:700;color:${color};">${escapeHtml(supera ? 'Cupo excedido' : x.estadoRaw)}</span></td>
      <td><span class="cupo-badge ${supera ? 'cupo-alerta' : 'cupo-ok'}" style="margin-top:0;">${x.ocupActual} / ${x.capMax} pax</span></td>
      <td>${escapeHtml(x.titular || '—')}</td>
    </tr>`;
  }).join('');
}

function exportarConsultaManillasCSV() {
  const filas = [...document.querySelectorAll('#lista-manillas-consulta tr')]
    .map(tr => [...tr.querySelectorAll('td')].map(td => td.innerText.replace(/\s+/g, ' ').trim()))
    .filter(c => c.length === 4);
  if (!filas.length) return alert('No hay manillas visibles para exportar.');
  exportarACSV(`Consulta_Manillas_${new Date().toISOString().split('T')[0]}.csv`, ['# Manilla', 'Estado', 'Asignada A', 'Fecha / Estancia'], filas);
}

function exportarOcupacionConsultasCSV() {
  const filas = [...document.querySelectorAll('#tabla-consultas-ocupacion tr')]
    .map(tr => [...tr.querySelectorAll('td')].map(td => td.innerText.replace(/\s+/g, ' ').trim()))
    .filter(c => c.length === 5);
  if (!filas.length) return alert('No hay registros de ocupación visibles para exportar.');
  exportarACSV(`Consulta_Ocupacion_${new Date().toISOString().split('T')[0]}.csv`, ['Apartamento', 'Propietario', 'Estado', 'Ocupacion / Cupo', 'Titular / Proximo'], filas);
}

// --- MÓDULO DE CLIENTES / USUARIOS / PERFIL ---

async function loadUsers() {
  const role = (localStorage.getItem('user_role') || 'propietario').toLowerCase().trim();
  const isAdmin = role === 'admin' || role === 'administrador';
  const isOperador = role === 'recepcionista' || role === 'operador';

  const rolVisible = isAdmin
    ? '👑 Administrador'
    : (isOperador ? '🛎️ Recepcionista / Operador' : '🏠 Propietario');

  const mostrarPerfil = (aviso = '') => {
    const adminView = document.getElementById('admin-users-view');
    const profileView = document.getElementById('non-admin-profile-view');
    if (adminView) adminView.style.display = 'none';
    if (profileView) profileView.style.display = 'block';

    const titleEl = document.getElementById('users-module-title');
    const descEl = document.getElementById('users-module-desc');
    if (titleEl) titleEl.innerText = 'Mi Perfil de Usuario';
    if (descEl) {
      descEl.innerText = aviso || 'Consulta y actualiza tus datos registrados.';
    }

    const inputNombre = document.getElementById('profile-nombre');
    const inputEmail = document.getElementById('profile-email');
    const inputRol = document.getElementById('profile-rol');

    if (inputNombre) inputNombre.value = localStorage.getItem('user_name') || '';
    if (inputEmail) inputEmail.value = localStorage.getItem('user_email') || '';
    if (inputRol) {
      if (inputRol.tagName === 'INPUT' || inputRol.tagName === 'TEXTAREA') {
        inputRol.value = rolVisible;
      } else {
        inputRol.textContent = rolVisible;
      }
    }

    loadedSections.add('clientes');
  };

  if (!isAdmin) {
    mostrarPerfil();
    return;
  }

  const adminView = document.getElementById('admin-users-view');
  const profileView = document.getElementById('non-admin-profile-view');
  if (adminView) adminView.style.display = 'block';
  if (profileView) profileView.style.display = 'none';

  const titleEl = document.getElementById('users-module-title');
  const descEl = document.getElementById('users-module-desc');
  if (titleEl) titleEl.innerText = 'Gestión de Clientes y Usuarios';
  if (descEl) descEl.innerText = 'Administra las cuentas registradas, permisos y roles de la plataforma.';

  try {
    const res = await authFetch(`${API_URL}/usuarios`);

    if (res.status === 403) {
      mostrarPerfil('Tu cuenta no tiene permisos de administrador para listar todos los usuarios.');
      return;
    }

    if (res.ok) {
      const data = await res.json();
      allUsers = Array.isArray(data) ? data : (data.usuarios || data.data || []);
      loadedSections.add('clientes');
      renderUsersTable(allUsers);
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar usuarios:', err);
    }
  }
}

function renderUsersTable(users) {
  const tbody = document.getElementById('users-list');
  if (!tbody) return;

  if (users.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; padding: 20px; color: #666;">No hay otros usuarios registrados.</td></tr>`;
    return;
  }

  tbody.innerHTML = users.map(usr => {
    const uId = usr.id || usr._id;
    const uNombre = usr.nombre || usr.name || 'Sin nombre';
    const uEmail = usr.email || 'Sin correo';
    const uRol = (usr.rol || 'propietario').toLowerCase();

    let rolBadge = `<span style="background:${PALETA_PANEL.exito}; color:white; padding:3px 8px; border-radius:12px; font-size:11px; font-weight:bold;">🏠 Propietario</span>`;
    if (uRol === 'admin' || uRol === 'administrador') {
      rolBadge = `<span style="background:${PALETA_PANEL.primario}; color:white; padding:3px 8px; border-radius:12px; font-size:11px; font-weight:bold;">👑 Administrador</span>`;
    } else if (uRol === 'recepcionista' || uRol === 'operador') {
      rolBadge = `<span style="background:${PALETA_PANEL.acento}; color:white; padding:3px 8px; border-radius:12px; font-size:11px; font-weight:bold;">🛎️ Recepcionista</span>`;
    }

    return `
      <tr>
        <td><strong>${escapeHtml(uNombre)}</strong></td>
        <td>${escapeHtml(uEmail)}</td>
        <td>${rolBadge}</td>
        <td>
          <button onclick="openUserModal('${escapeJs(uId)}', '${escapeJs(uNombre)}', '${escapeJs(uEmail)}', '${escapeJs(uRol)}')" style="background:#ffc107; border:none; padding:5px 8px; border-radius:3px; cursor:pointer; font-weight:bold; color:#000;">✏️ Editar Rol / Datos</button>
          <button onclick="eliminarUsuario('${escapeJs(uId)}', '${escapeJs(uNombre)}')" style="background:#dc3545; border:none; padding:5px 8px; border-radius:3px; cursor:pointer; font-weight:bold; color:#fff; margin-left:4px;">🗑️ Eliminar</button>
        </td>
      </tr>
    `;
  }).join('');
}

const filtrarUsuarios = debounce(() => {
  const texto = (document.getElementById('search-users-input')?.value || '').toLowerCase();
  const filtered = allUsers.filter(u => {
    const nombre = (u.nombre || '').toLowerCase();
    const email = (u.email || '').toLowerCase();
    const rol = (u.rol || '').toLowerCase();
    return nombre.includes(texto) || email.includes(texto) || rol.includes(texto);
  });
  renderUsersTable(filtered);
}, 200);

function openCreateUserModal() {
  const form = document.getElementById('create-user-form');
  if (form) form.reset();
  const modal = document.getElementById('create-user-modal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function closeCreateUserModal() {
  const modal = document.getElementById('create-user-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
}

async function guardarNuevoUsuarioAdmin(event) {
  event.preventDefault();
  await ejecutarConBloqueoBoton(event, 'Guardando...', async () => {
    const nombre = document.getElementById('create-user-nombre').value;
    const email = document.getElementById('create-user-email').value;
    const password = document.getElementById('create-user-password').value;
    const rol = document.getElementById('create-user-rol').value;
    const edificio_id = localStorage.getItem('edificio_id') || null;

    try {
      const res = await authFetch(`${API_URL}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre,
          email,
          password,
          rol,
          ...(edificio_id ? { edificio_id } : {})
        })
      });

      const data = await res.json();
      if (res.ok) {
        alert('¡Usuario creado con éxito!');
        closeCreateUserModal();
        loadUsers();
      } else {
        alert('Error al crear usuario: ' + (data.mensaje || data.error || 'No se pudo completar la operación'));
      }
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        alert('Error de conexión con el servidor.');
      }
    }
  });
}

function openUserModal(id, nombre, email, rol) {
  setElementValue('edit-user-id', id);
  setElementValue('edit-user-nombre', nombre);
  setElementValue('edit-user-email', email);
  setElementValue('edit-user-rol', rol.includes('admin') ? 'admin' : (rol.includes('recep') ? 'recepcionista' : 'propietario'));
  setElementValue('edit-user-password', '');

  cargarApartamentosEnModalUsuario(id, email);

  const rolSel = document.getElementById('edit-user-rol');
  if (rolSel && !rolSel.dataset.listenerAsignar) {
    rolSel.dataset.listenerAsignar = '1';
    rolSel.addEventListener('change', () => {
      const box = document.getElementById('asignar-aptos-propietario-box');
      if (box) {
        box.style.display = rolSel.value.toLowerCase().includes('propietario') ? 'block' : 'none';
      }
    });
  }

  const modal = document.getElementById('user-modal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function closeUserModal() {
  const modal = document.getElementById('user-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.style.display = 'none';
}

async function guardarEdicionUsuario(event) {
  event.preventDefault();
  await ejecutarConBloqueoBoton(event, 'Actualizando...', async () => {
    const uId = document.getElementById('edit-user-id').value;
    const nombre = document.getElementById('edit-user-nombre').value;
    const email = document.getElementById('edit-user-email').value;
    const rol = document.getElementById('edit-user-rol').value;
    const nuevoPassword = document.getElementById('edit-user-password').value;

    try {
      const res = await authFetch(`${API_URL}/usuarios/${uId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre, email, rol })
      });

      if (!res.ok) {
        const data = await res.json();
        alert('Error: ' + (data.mensaje || 'No se pudo actualizar el usuario'));
        return;
      }

      if (nuevoPassword.trim() !== '') {
        await authFetch(`${API_URL}/usuarios/${uId}/password`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nuevoPassword })
        });
      }

      await guardarAsignacionApartamentosUsuario(uId, email, nombre);

      alert('¡Usuario y credenciales actualizados con éxito!');
      closeUserModal();
      loadUsers();
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        alert('Error de conexión con el servidor');
      }
    }
  });
}

async function eliminarUsuario(id, nombre) {
  if (!confirm(`¿Estás seguro de eliminar la cuenta de "${nombre}"?`)) return;

  try {
    const res = await authFetch(`${API_URL}/usuarios/${id}`, {
      method: 'DELETE'
    });

    if (res.ok) {
      alert('Usuario eliminado correctamente.');
      loadUsers();
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      alert('Error de conexión');
    }
  }
}

async function actualizarMiPerfil(event) {
  event.preventDefault();
  const nuevoNombre = document.getElementById('profile-nombre').value;
  localStorage.setItem('user_name', nuevoNombre);
  applyRolePermissions();
  alert('¡Perfil actualizado con éxito!');
}

// --- ASIGNACIÓN DE APARTAMENTOS PREVIOS A CUENTAS DE PROPIETARIO ---

async function obtenerHabitacionesDelEdificioParaAsignar() {
  const edificioId = localStorage.getItem('edificio_id');
  const queryParams = new URLSearchParams({ limit: '500' });
  if (edificioId) queryParams.set('edificio_id', edificioId);

  const res = await authFetch(`${API_URL}/habitaciones?${queryParams.toString()}&_=${Date.now()}`, {
    cache: 'no-store'
  });
  if (!res.ok) return [];

  const data = await res.json();
  let rooms = Array.isArray(data) ? data : (data.habitaciones || data.data || []);
  if (edificioId) {
    rooms = rooms.filter(r => String(r.edificio_id ?? '') === String(edificioId));
  }
  return rooms;
}

function asegurarSeccionAsignarApartamentosEnModal() {
  const modal = document.getElementById('user-modal');
  if (!modal || document.getElementById('asignar-aptos-propietario-box')) return;

  const rolSelect = document.getElementById('edit-user-rol');
  const anchor = rolSelect ? rolSelect.closest('form') || rolSelect.parentElement : modal.querySelector('form') || modal;

  const box = document.createElement('div');
  box.id = 'asignar-aptos-propietario-box';
  box.style.cssText =
    `margin-top:14px; padding:12px; background:${PALETA_PANEL.superficie}; border:1px solid ${PALETA_PANEL.borde}; border-radius:8px; max-height:220px; overflow-y:auto;`;
  box.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
      <strong style="font-size:13px; color:${PALETA_PANEL.primario};">🏠 Apartamentos Asignados (Propietario)</strong>
      <input
        type="text"
        id="filtro-aptos-asignar"
        placeholder="Filtrar apto..."
        oninput="filtrarListaApartamentosAsignar()"
        style="padding:4px 8px; border:1px solid ${PALETA_PANEL.borde}; border-radius:4px; font-size:12px; width:130px;"
      />
    </div>
    <div id="lista-aptos-checkboxes" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(150px, 1fr)); gap:6px; font-size:12px;">
      <span style="color:#64748b;">Cargando apartamentos...</span>
    </div>
  `;

  const submitBtn = anchor.querySelector('button[type="submit"], input[type="submit"]');
  if (submitBtn && submitBtn.parentElement) {
    submitBtn.parentElement.insertBefore(box, submitBtn);
  } else {
    anchor.appendChild(box);
  }
}

function filtrarListaApartamentosAsignar() {
  const filtro = (document.getElementById('filtro-aptos-asignar')?.value || '').trim().toLowerCase();
  const contenedor = document.getElementById('lista-aptos-checkboxes');
  if (!contenedor) return;

  contenedor.querySelectorAll('label[data-apto-label]').forEach(lbl => {
    const texto = lbl.getAttribute('data-apto-label') || '';
    lbl.style.display = !filtro || texto.includes(filtro) ? 'flex' : 'none';
  });
}

async function cargarApartamentosEnModalUsuario(userId, userEmail) {
  asegurarSeccionAsignarApartamentosEnModal();
  const box = document.getElementById('asignar-aptos-propietario-box');
  const rolSelect = document.getElementById('edit-user-rol');
  const rolActual = (rolSelect?.value || '').toLowerCase();

  const filtroInput = document.getElementById('filtro-aptos-asignar');
  if (filtroInput) filtroInput.value = '';

  if (box) {
    box.style.display = rolActual.includes('propietario') ? 'block' : 'none';
  }

  const contenedor = document.getElementById('lista-aptos-checkboxes');
  if (!contenedor) return;

  contenedor.innerHTML = '<span style="color:#64748b;">Cargando apartamentos...</span>';

  try {
    habitacionesEdificioCache = await obtenerHabitacionesDelEdificioParaAsignar();

    if (!habitacionesEdificioCache.length) {
      contenedor.innerHTML = '<span style="color:#64748b;">No hay apartamentos registrados en este edificio.</span>';
      return;
    }

    const emailLower = String(userEmail || '').trim().toLowerCase();

    contenedor.innerHTML = habitacionesEdificioCache
      .map(room => {
        const rId = room.id || room._id;
        const num = room.numero || room.room_number || 'S/N';
        const etiqueta = /^apto/i.test(String(num).trim()) ? num : `Apto ${num}`;

        const propId = String(room.propietario_id ?? room.user_id ?? room.usuario_id ?? '').trim();
        const propEmail = String(room.email_propietario ?? '').trim().toLowerCase();
        const asignadoEste =
          (userId && propId && propId === String(userId)) ||
          (emailLower && propEmail && propEmail === emailLower);

        const otroDuenio = !asignadoEste && (propId || propEmail) ? ` · ${propEmail || 'Otro'}` : '';

        return `
          <label
            data-apto-label="${escapeHtml(`${etiqueta} ${propEmail}`.toLowerCase())}"
            style="display:flex; align-items:center; gap:6px; padding:6px 8px; background:${asignadoEste ? '#eff6ff' : '#ffffff'}; border:1px solid ${asignadoEste ? PALETA_PANEL.acento : '#e2e8f0'}; border-radius:6px; cursor:pointer;"
          >
            <input
              type="checkbox"
              class="chk-asignar-apto"
              value="${escapeHtml(rId)}"
              ${asignadoEste ? 'checked' : ''}
            />
            <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(etiqueta + otroDuenio)}">
              <strong>${escapeHtml(etiqueta)}</strong><small style="color:#64748b;">${escapeHtml(otroDuenio)}</small>
            </span>
          </label>
        `;
      })
      .join('');
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      contenedor.innerHTML = '<span style="color:#dc2626;">Error al cargar apartamentos.</span>';
    }
  }
}

async function guardarAsignacionApartamentosUsuario(uId, email, nombre) {
  const rolActual = (document.getElementById('edit-user-rol')?.value || '').toLowerCase();
  if (!rolActual.includes('propietario')) return;

  const checks = Array.from(document.querySelectorAll('.chk-asignar-apto'));
  if (!checks.length) return;

  const seleccionados = new Set(checks.filter(c => c.checked).map(c => String(c.value)));
  const partesNombre = String(nombre || '').trim().split(/\s+/);
  const primerNombre = partesNombre[0] || '';
  const apellidos = partesNombre.slice(1).join(' ') || '';

  const promesas = habitacionesEdificioCache.map(async room => {
    const rId = String(room.id || room._id);
    const propId = String(room.propietario_id ?? room.user_id ?? room.usuario_id ?? '').trim();
    const propEmail = String(room.email_propietario ?? '').trim().toLowerCase();
    const estabaAsignado =
      (uId && propId && propId === String(uId)) ||
      (email && propEmail && propEmail === String(email).trim().toLowerCase());

    const debeEstarAsignado = seleccionados.has(rId);

    if (debeEstarAsignado) {
      return authFetch(`${API_URL}/habitaciones/${rId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          propietario_id: uId,
          user_id: uId,
          usuario_id: uId,
          email_propietario: email,
          ...(primerNombre ? { nombres_propietario: primerNombre } : {}),
          ...(apellidos ? { apellidos_propietario: apellidos } : {})
        })
      });
    }

    if (!debeEstarAsignado && estabaAsignado) {
      return authFetch(`${API_URL}/habitaciones/${rId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          propietario_id: null,
          user_id: null,
          usuario_id: null,
          email_propietario: null
        })
      });
    }

    return null;
  });

  await Promise.all(promesas);
  loadedSections.delete('habitaciones');
}

// --- MÓDULO DE HABITACIONES / PROPIEDADES ---

function obtenerCapacidadSugeridaHabitacion(room) {
  if (!room) return 4;
  const rawCap = room.capacidad_maxima ?? room.capacidad ?? room.cupo_maximo ?? room.max_huespedes;
  if (rawCap !== undefined && rawCap !== null && String(rawCap).trim() !== '') {
    const parsed = Number(rawCap);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  const tipo = String(room.tipo || room.type || '').toLowerCase();
  if (tipo.includes('estudio') || tipo.includes('sencilla') || tipo.includes('1 hab') || tipo.includes('1 alcoba')) return 2;
  if (tipo.includes('penthouse') || tipo.includes('familiar') || tipo.includes('3 hab') || tipo.includes('3 alcobas')) return 6;
  return 4;
}

function obtenerOcupantesActualesHabitacion(room) {
  if (!room) return 0;
  const estado = String(room.estado || room.status || '').toLowerCase();

  if (estado === 'disponible') return 0;

  if (typeof room.total_huespedes === 'number') return room.total_huespedes;
  if (typeof room.huespedes_actuales === 'number') return room.huespedes_actuales;

  const reservaActiva = (allReservas || []).find(r => {
    const mismoApto =
      (r.habitacion_id && String(r.habitacion_id) === String(room.id ?? room._id)) ||
      (r.habitacion_numero && String(r.habitacion_numero).trim().toLowerCase() === String(room.numero || room.room_number || '').trim().toLowerCase());
    if (!mismoApto) return false;
    const estRes = String(r.estado || '').toLowerCase();
    return estRes === 'ocupada' || estRes === 'confirmada';
  });

  if (reservaActiva) {
    const acompCount = Array.isArray(reservaActiva.huespedes_detalle)
      ? reservaActiva.huespedes_detalle.length
      : Number(reservaActiva.total_acompanantes || reservaActiva.acompanantes_count || 0);
    return 1 + Math.max(0, acompCount);
  }

  if (estado === 'ocupada') {
    return 1;
  }

  return 0;
}

function obtenerBadgeCupoHabitacion(room) {
  const cap = obtenerCapacidadSugeridaHabitacion(room);
  const ocup = obtenerOcupantesActualesHabitacion(room);
  const supera = ocup > cap;
  const cls = supera ? 'cupo-badge cupo-alerta' : 'cupo-badge cupo-ok';
  const icono = supera ? '⚠️' : '👥';
  const aviso = supera ? ' · Cupo excedido' : '';
  return `<br><span class="${cls}">${icono} Cupo: ${ocup} / ${cap} huéspedes${aviso}</span>`;
}

async function loadRooms() {
  const role = (localStorage.getItem('user_role') || 'propietario').toLowerCase().trim();
  const userId = localStorage.getItem('user_id');
  const userEmail = localStorage.getItem('user_email') || '';
  const edificioId = localStorage.getItem('edificio_id');

  try {
    const queryParams = new URLSearchParams({ limit: '500' });
    if (edificioId) {
      queryParams.set('edificio_id', edificioId);
    }

    const res = await authFetch(`${API_URL}/habitaciones?${queryParams.toString()}`);
    if (!res.ok) return;

    const data = await res.json();
    let rooms = Array.isArray(data) ? data : (data.habitaciones || data.data || []);

    if (edificioId) {
      rooms = rooms.filter(room => String(room.edificio_id) === String(edificioId));
    }

    if (role === 'propietario') {
      rooms = rooms.filter(room => {
        const idCoincide = userId && String(room.propietario_id || room.user_id || room.usuario_id) === String(userId);
        const emailCoincide = userEmail && String(room.email_propietario || '').toLowerCase() === userEmail;
        return idCoincide || emailCoincide;
      });
    }

    allRooms = rooms;
    loadedSections.add('habitaciones');
    renderRoomsTable(allRooms);
    updateKPIs(allRooms);
    actualizarBadgeCheckOuts();
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar habitaciones:', err);
    }
  }
}

function renderRoomsTable(rooms) {
  const tbody = document.getElementById('rooms-list');
  if (!tbody) return;

  const role = (localStorage.getItem('user_role') || 'propietario').toLowerCase().trim();
  const isAdmin = role === 'admin' || role === 'administrador';
  const isPropietario = role === 'propietario';

  if (rooms.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 20px; color: #666;">No hay propiedades registradas o asociadas a tu cuenta.</td></tr>`;
    return;
  }

  tbody.innerHTML = rooms.map(room => {
    const estado = room.estado || room.status || 'Disponible';
    const estadoLower = estado.toLowerCase();
    const roomId = room.id || room._id;
    const numeroApto = room.numero || room.room_number || '';
    const tipoApto = room.tipo || room.type || '';
    const precioApto = room.precio_noche || room.precio || room.price || 0;
    const capApto = room.capacidad ?? obtenerCapacidadSugeridaHabitacion(room);

    const nombresP = room.nombres_propietario || '';
    const apellidosP = room.apellidos_propietario || '';
    const emailP = room.email_propietario || '';
    const celularP = room.celular_propietario || '';

    const nombreCompleto = nombresP ? `${nombresP} ${apellidosP}` : 'Administración';
    const contactoP = celularP || emailP || 'N/A';

    const huespedInfo = room.proximo_huesped
      ? `<br><small style="color:${PALETA_PANEL.acento}; font-weight:bold;">👤 Titular: ${escapeHtml(room.proximo_huesped)}</small>`
      : '';

    let fechasInfo = '';
    if (room.fecha_ingreso || room.fecha_inicio) {
      const fInicio = room.fecha_ingreso || room.fecha_inicio;
      const fFin = room.fecha_salida || room.fecha_fin || 'N/A';
      fechasInfo = `<br><small style="color:${PALETA_PANEL.exito}; font-weight:bold;">📅 ${escapeHtml(fInicio)} ➔ ${escapeHtml(fFin)}</small>`;
    }

    const cupoInfoHtml = obtenerBadgeCupoHabitacion(room);

    let actionButtons = '';

    if (!isPropietario) {
      if (estadoLower === 'disponible') {
        actionButtons += `<button class="btn-checkin" onclick="realizarCheckIn('${escapeJs(roomId)}')">Check-In Directo</button> `;
      } else if (estadoLower.includes('reservado') || estadoLower.includes('por llegar')) {
        actionButtons += `<button onclick="confirmarIngresoHuesped('${escapeJs(roomId)}')" style="background:${PALETA_PANEL.exito}; color:white; border:none; padding:6px 10px; border-radius:4px; cursor:pointer; font-weight:bold; margin-right:4px;">✅ Aprobar Check-In</button> `;
        actionButtons += `<button onclick="cancelarPreReserva('${escapeJs(roomId)}', '${escapeJs(numeroApto)}')" style="background:#dc3545; color:white; border:none; padding:6px 10px; border-radius:4px; cursor:pointer; font-weight:bold; margin-right:4px;">❌ Cancelar</button> `;
      } else if (estadoLower === 'ocupada') {
        actionButtons += `<button class="btn-checkout" onclick="realizarCheckOut('${escapeJs(roomId)}')">Check-Out</button> `;
      }
    } else {
      if (estadoLower === 'disponible') {
        actionButtons += `<button onclick="openCheckInModal('${escapeJs(roomId)}', '${escapeJs(numeroApto)}')" style="background:${PALETA_PANEL.acento}; border:none; padding:5px 8px; border-radius:3px; cursor:pointer; color: #fff; font-weight: bold;">📅 Informar Reserva</button>`;
      } else if (estadoLower.includes('reservado') || estadoLower.includes('por llegar')) {
        actionButtons += `<button onclick="cancelarPreReserva('${escapeJs(roomId)}', '${escapeJs(numeroApto)}')" style="background:#dc3545; color:white; border:none; padding:5px 8px; border-radius:3px; cursor:pointer; font-weight:bold;">❌ Cancelar Reserva</button>`;
      } else if (estadoLower === 'ocupada') {
        actionButtons += `<small style="color:#e0a800; font-weight:bold;">🔴 Inmueble Ocupado</small>`;
      }
    }

    if (isAdmin) {
      actionButtons += `<button onclick="openEditRoomModal('${escapeJs(roomId)}', '${escapeJs(numeroApto)}', '${escapeJs(tipoApto)}', ${Number(precioApto) || 0}, '${escapeJs(nombresP)}', '${escapeJs(apellidosP)}', '${escapeJs(emailP)}', '${escapeJs(celularP)}', ${Number(capApto) || 4})" style="background:#ffc107; border:none; padding:5px 8px; border-radius:3px; cursor:pointer; color: #000; font-weight: bold; margin-left: 4px; margin-right: 4px;">Editar</button>`;
      actionButtons += `<button onclick="eliminarHabitacion('${escapeJs(roomId)}', '${escapeJs(numeroApto)}')" style="background:#dc3545; border:none; padding:5px 8px; border-radius:3px; cursor:pointer; color: #fff; font-weight: bold;">Eliminar</button>`;
    }

    let badgeColor = PALETA_PANEL.exito;
    if (estadoLower.includes('reservado') || estadoLower.includes('por llegar')) badgeColor = PALETA_PANEL.acento;
    if (estadoLower === 'ocupada') badgeColor = '#e0a800';

    return `
      <tr>
        <td class="admin-only" style="text-align: center;"><input type="checkbox" class="room-checkbox" value="${escapeHtml(roomId)}" data-numero="${escapeHtml(numeroApto)}"></td>
        <td><strong>${escapeHtml(numeroApto)}</strong></td>
        <td>${escapeHtml(tipoApto)}</td>
        <td>$${Number(precioApto).toLocaleString()}</td>
        <td>${escapeHtml(nombreCompleto)}<br><small style="color: #666;">${escapeHtml(contactoP)}</small></td>
        <td>
          <span class="status" style="background-color: ${badgeColor}; color: white; padding: 4px 8px; border-radius: 12px; font-size: 12px; font-weight: bold;">${escapeHtml(estado)}</span>
          ${huespedInfo}
          ${fechasInfo}
          ${cupoInfoHtml}
        </td>
        <td>${actionButtons}</td>
      </tr>
    `;
  }).join('');

  applyRolePermissions();
}

async function enviarAvisoCheckIn(event) {
  event.preventDefault();
  await ejecutarConBloqueoBoton(event, 'Registrando reserva...', async () => {
    const roomId = document.getElementById('checkin-room-id').value;
    const fechaInicio = document.getElementById('checkin-fecha-inicio').value;
    const fechaFin = document.getElementById('checkin-fecha-fin').value;
    const huesped = document.getElementById('checkin-huesped').value;

    if (!isValidDateRange(fechaInicio, fechaFin)) {
      alert('Ingresa fechas válidas y asegúrate de que la fecha fin sea posterior a la fecha de inicio.');
      return;
    }

    try {
      const res = await authFetch(`${API_URL}/habitaciones/${roomId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          estado: 'Reservado / Por llegar',
          proximo_huesped: huesped,
          fecha_ingreso: fechaInicio,
          fecha_salida: fechaFin
        })
      });

      if (res.ok) {
        alert(`¡Reserva registrada desde el ${fechaInicio} hasta el ${fechaFin}! Queda pendiente de aprobación por recepción.`);
        closeCheckInModal();
        loadRooms();
      } else {
        const data = await res.json();
        alert('Error: ' + (data.mensaje || data.error || 'No se pudo registrar el aviso'));
      }
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        console.error('Error:', err);
        alert('Error de conexión con el servidor');
      }
    }
  });
}

async function cancelarPreReserva(id, numeroApto) {
  if (!confirm(`¿Estás seguro de cancelar la reserva para el Apto ${numeroApto}? Volverá a estar Disponible.`)) return;

  try {
    const res = await authFetch(`${API_URL}/habitaciones/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        estado: 'Disponible',
        proximo_huesped: null,
        fecha_ingreso: null,
        fecha_salida: null
      })
    });

    if (res.ok) {
      alert(`Reserva del Apto ${numeroApto} cancelada exitosamente.`);
      loadRooms();
    } else {
      const data = await res.json();
      alert('Error al cancelar: ' + (data.mensaje || data.error || 'No se pudo completar la operación'));
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error:', err);
      alert('Error de conexión con el servidor');
    }
  }
}

// --- PARSER UNIVERSAL DE ESCÁNER (COLOMBIA TRADICIONAL, MRZ / CANADÁ / EXTRANJEROS Y TEXTO PLANO) ---

function normalizarPaisMRZ(codigoPais) {
  const cod = (codigoPais || '').replace(/[^A-Z]/gi, '').toUpperCase();
  const mapa = {
    COL: 'COLOMBIA',
    CAN: 'CANADÁ',
    USA: 'ESTADOS UNIDOS',
    MEX: 'MÉXICO',
    VEN: 'VENEZUELA',
    PER: 'PERÚ',
    ECU: 'ECUADOR',
    CHL: 'CHILE',
    ARG: 'ARGENTINA',
    BRA: 'BRASIL',
    ESP: 'ESPAÑA',
    FRA: 'FRANCIA',
    DEU: 'ALEMANIA',
    GBR: 'REINO UNIDO'
  };
  return mapa[cod] || cod;
}

function convertirFechaYYMMDD(raw6, esNacimiento = true) {
  if (!/^[0-9]{6}$/.test(raw6 || '')) return '';
  const yy = parseInt(raw6.substring(0, 2), 10);
  const mm = raw6.substring(2, 4);
  const dd = raw6.substring(4, 6);

  let siglo;
  if (esNacimiento) {
    siglo = yy > 26 ? '19' : '20';
  } else {
    siglo = yy >= 70 ? '19' : '20';
  }
  const anioFull = `${siglo}${yy < 10 ? '0' + yy : yy}`;
  return `${dd}/${mm}/${anioFull}`;
}

function parsearMRZ(texto) {
  const limpio = texto.toUpperCase().replace(/\s+/g, ' ').trim();
  const res = {
    tipoDoc: '',
    doc: '',
    ap1: '',
    ap2: '',
    nom1: '',
    nom2: '',
    gn: '',
    fdn: '',
    pais: ''
  };

  const mrzPasaporteNombre = limpio.match(
    /(?:^|[^A-Z0-9])([PVAC])<([A-Z]{3})([A-ZÁÉÍÓÚÑ<]+?)<<([A-ZÁÉÍÓÚÑ<]+)/
  );
  if (mrzPasaporteNombre) {
    res.tipoDoc = mrzPasaporteNombre[1] === 'P' ? 'PA' : 'CE';
    res.pais = normalizarPaisMRZ(mrzPasaporteNombre[2]);

    const apellidosPartes = mrzPasaporteNombre[3].split('<').filter(Boolean);
    const nombresPartes = mrzPasaporteNombre[4].split('<').filter(Boolean);

    res.ap1 = apellidosPartes[0] || '';
    res.ap2 = apellidosPartes.slice(1).join(' ') || '';
    res.nom1 = nombresPartes[0] || '';
    res.nom2 = nombresPartes.slice(1).join(' ') || '';
  }

  const mrzPasaporteLinea2 = limpio.match(
    /\b([A-Z0-9<]{6,9})[0-9<]([A-Z]{3})([0-9]{6})[0-9<]([MF<])/
  );
  if (mrzPasaporteLinea2) {
    res.doc = mrzPasaporteLinea2[1].replace(/<+$/g, '').replace(/</g, '');
    if (!res.pais) res.pais = normalizarPaisMRZ(mrzPasaporteLinea2[2]);
    res.fdn = convertirFechaYYMMDD(mrzPasaporteLinea2[3], true);
    if (mrzPasaporteLinea2[4] === 'M' || mrzPasaporteLinea2[4] === 'F') {
      res.gn = mrzPasaporteLinea2[4];
    }
  }

  if (!res.doc || !res.nom1) {
    const matchDocMRZ =
      limpio.match(/\b(?:IC|ID|I)([A-Z]{3})([A-Z0-9]{6,12})\b/) ||
      limpio.match(/\b([0-9]{6,10})\b/);
    if (matchDocMRZ) {
      if (matchDocMRZ[2]) {
        res.doc = matchDocMRZ[2];
        if (!res.pais) res.pais = normalizarPaisMRZ(matchDocMRZ[1]);
        if (!res.tipoDoc) res.tipoDoc = matchDocMRZ[1] === 'COL' ? 'CC | NUEVO FORMATO' : 'CE';
      } else if (!res.doc) {
        res.doc = matchDocMRZ[1];
      }
    }

    const matchNombresMRZ =
      limpio.match(/([A-ZÁÉÍÓÚÑ]+)<([A-ZÁÉÍÓÚÑ]+)<<([A-ZÁÉÍÓÚÑ]+)(?:<([A-ZÁÉÍÓÚÑ]+))?/) ||
      limpio.match(/([A-ZÁÉÍÓÚÑ]+)<<([A-ZÁÉÍÓÚÑ]+)(?:<([A-ZÁÉÍÓÚÑ]+))?/);

    if (matchNombresMRZ) {
      if (matchNombresMRZ.length === 5) {
        res.ap1 = matchNombresMRZ[1] || '';
        res.ap2 = matchNombresMRZ[2] || '';
        res.nom1 = matchNombresMRZ[3] || '';
        res.nom2 = matchNombresMRZ[4] || '';
      } else {
        res.ap1 = matchNombresMRZ[1] || '';
        res.nom1 = matchNombresMRZ[2] || '';
        res.nom2 = matchNombresMRZ[3] || '';
      }
    } else {
      const partesMRZ = limpio.split('<<');
      if (partesMRZ.length >= 2) {
        const aps = partesMRZ[0].split('<').filter(Boolean);
        const noms = partesMRZ[1].split('<').filter(Boolean);
        if (!res.ap1) res.ap1 = aps[aps.length - 2] || aps[0] || '';
        if (!res.ap2 && aps.length >= 2) res.ap2 = aps[aps.length - 1] || '';
        if (!res.nom1) res.nom1 = noms[0] || '';
        if (!res.nom2) res.nom2 = noms[1] || '';
      }
    }

    const matchFechaMRZ = limpio.match(/([0-9]{6})[0-9<]([FM])(?:[0-9<]{6})?[0-9<]?([A-Z]{3})?/);
    if (matchFechaMRZ) {
      if (!res.fdn) res.fdn = convertirFechaYYMMDD(matchFechaMRZ[1], true);
      if (!res.gn) res.gn = matchFechaMRZ[2].toUpperCase();
      if (!res.pais && matchFechaMRZ[3]) res.pais = normalizarPaisMRZ(matchFechaMRZ[3]);
    }
  }

  return res;
}

function seleccionarTipoDoc(elementIdOrEl, nuevoValor) {
  const el = typeof elementIdOrEl === 'string'
    ? document.getElementById(elementIdOrEl)
    : elementIdOrEl;
  if (!el || !nuevoValor) return;
  const existe = Array.from(el.options).some(opt => opt.value === nuevoValor);
  if (existe) {
    el.value = nuevoValor;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function procesarEscaneoCedula(textoRaw, target) {
  if (!textoRaw || textoRaw.trim().length < 6) return;

  const texto = textoRaw.replace(/[\r\n\t]+/g, ' ').trim();
  let tipoDoc = '', doc = '', ap1 = '', ap2 = '', nom1 = '', nom2 = '', gn = '', fdn = '', rh = '', pais = '';

  const pareceMRZ =
    texto.includes('<') ||
    /\b(IC|ID|P<)[A-Z]{2,3}/i.test(texto) ||
    /\bCAN\b/i.test(texto);

  if (pareceMRZ) {
    const mrz = parsearMRZ(texto);
    ({ tipoDoc, doc, ap1, ap2, nom1, nom2, gn, fdn, pais } = mrz);
  } else {
    const matchTrad = texto.match(
      /^([A-Z0-9-]{5,15})\s+([A-ZÁÉÍÓÚÑ]+)(?:\s+([A-ZÁÉÍÓÚÑ]+))?\s+([A-ZÁÉÍÓÚÑ]+)(?:\s+([A-ZÁÉÍÓÚÑ]+))?\s+([MF])(?:\s*([0-9]{8}))?(?:\s*([A-Z0-9+-]{1,4}))?$/i
    );

    if (matchTrad) {
      doc = matchTrad[1].toUpperCase();
      const w2 = (matchTrad[2] || '').toUpperCase();
      const w3 = (matchTrad[3] || '').toUpperCase();
      const w4 = (matchTrad[4] || '').toUpperCase();
      const w5 = (matchTrad[5] || '').toUpperCase();

      ap1 = w2;
      if (w5) {
        ap2 = w3;
        nom1 = w4;
        nom2 = w5;
      } else {
        nom1 = w3;
        nom2 = w4;
      }

      gn = (matchTrad[6] || '').toUpperCase();

      const rawFecha = matchTrad[7] || '';
      if (rawFecha.length === 8) {
        const primerosCuatro = parseInt(rawFecha.substring(0, 4), 10);
        if (primerosCuatro >= 1900 && primerosCuatro <= 2099) {
          fdn = `${rawFecha.substring(6, 8)}/${rawFecha.substring(4, 6)}/${rawFecha.substring(0, 4)}`;
        } else {
          fdn = `${rawFecha.substring(0, 2)}/${rawFecha.substring(2, 4)}/${rawFecha.substring(4, 8)}`;
        }
      }

      rh = (matchTrad[8] || '').toUpperCase();
    } else {
      const docMatch = texto.match(/\b([0-9]{6,10}|[A-Z]{1,2}[0-9]{6,9})\b/i);
      if (docMatch) doc = docMatch[1].toUpperCase();

      const fecha8Match = texto.match(/\b([0-9]{8})\b/);
      if (fecha8Match) {
        const f8 = fecha8Match[1];
        const y4 = parseInt(f8.substring(0, 4), 10);
        fdn = (y4 >= 1900 && y4 <= 2099)
          ? `${f8.substring(6, 8)}/${f8.substring(4, 6)}/${f8.substring(0, 4)}`
          : `${f8.substring(0, 2)}/${f8.substring(2, 4)}/${f8.substring(4, 8)}`;
      }

      const gnMatch = texto.match(/\b([MF])\b/i);
      if (gnMatch) gn = gnMatch[1].toUpperCase();

      const rhMatch = texto.match(/\b(O\+|O-|A\+|A-|B\+|B-|AB\+|AB-)\b/i);
      if (rhMatch) rh = rhMatch[1].toUpperCase();

      const palabras = texto
        .replace(/[^A-ZÁÉÍÓÚÑ\s]/gi, ' ')
        .split(/\s+/)
        .map(p => p.trim().toUpperCase())
        .filter(p => p.length >= 2 && !/^(CC|CE|PA|TI|RC|COL|CAN|USA)$/.test(p));

      if (palabras.length >= 2) {
        ap1 = palabras[0] || '';
        ap2 = palabras.length >= 4 ? (palabras[1] || '') : '';
        nom1 = palabras.length >= 4 ? (palabras[2] || '') : (palabras[1] || '');
        nom2 = palabras.length >= 4 ? (palabras[3] || '') : (palabras[2] || '');
      }
    }
  }

  if (target === 'titular') {
    if (tipoDoc) seleccionarTipoDoc('checkin-op-tipo-doc', tipoDoc);
    if (doc) setElementValue('checkin-op-documento', doc);
    if (ap1) setElementValue('checkin-op-apellido1', ap1);
    if (ap2) setElementValue('checkin-op-apellido2', ap2);
    if (nom1) setElementValue('checkin-op-nombre1', nom1);
    if (nom2) setElementValue('checkin-op-nombre2', nom2);
    if (gn) setElementValue('checkin-op-gn', gn);
    if (fdn) setElementValue('checkin-op-fdn', fdn);
    if (rh) setElementValue('checkin-op-rh', rh);
    if (pais) setElementValue('checkin-op-pais', pais);
  } else if (typeof target === 'string' && target.startsWith('acomp-')) {
    const fila = document.getElementById(target);
    if (fila) {
      const selectAcomp = fila.querySelector('.acomp-tipo-doc');
      if (tipoDoc && selectAcomp) seleccionarTipoDoc(selectAcomp, tipoDoc);
      if (doc) fila.querySelector('.acomp-doc').value = doc;
      if (ap1) fila.querySelector('.acomp-apellido1').value = ap1;
      if (ap2) fila.querySelector('.acomp-apellido2').value = ap2;
      if (nom1) fila.querySelector('.acomp-nombre1').value = nom1;
      if (nom2) fila.querySelector('.acomp-nombre2').value = nom2;
      if (gn) fila.querySelector('.acomp-gn').value = gn;
      if (fdn) fila.querySelector('.acomp-fdn').value = fdn;
      if (rh) fila.querySelector('.acomp-rh').value = rh;
      if (pais && fila.querySelector('.acomp-pais')) fila.querySelector('.acomp-pais').value = pais;
    }
  } else if (target === 'nuevo-acomp') {
    asegurarCamposCompletosNuevoAcompanante();

    if (tipoDoc) seleccionarTipoDoc('add-acomp-tipo-doc', tipoDoc);
    if (doc) setElementValue('add-acomp-doc', doc);
    if (ap1) setElementValue('add-acomp-apellido1', ap1);
    if (ap2) setElementValue('add-acomp-apellido2', ap2);
    if (nom1) setElementValue('add-acomp-nombre1', nom1);
    if (nom2) setElementValue('add-acomp-nombre2', nom2);
    if (gn) setElementValue('add-acomp-gn', gn);
    if (fdn) setElementValue('add-acomp-fdn', fdn);
    if (rh) setElementValue('add-acomp-rh', rh);
    if (pais) setElementValue('add-acomp-pais', pais);

    const edadCalc = calcularEdadDesdeDDMMAAAA(fdn);
    if (edadCalc !== '') {
      setElementValue('add-acomp-edad', edadCalc);
    }
  }
}

async function obtenerManillasDisponibles() {
  try {
    const res = await authFetch(`${API_URL}/inventario/manillas?_=${Date.now()}`, {
      cache: 'no-store'
    });
    if (res.ok) {
      const data = await res.json();
      const lista = Array.isArray(data) ? data : [];
      return lista
        .filter(m => {
          const cod = String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim();
          const asig = asignacionesManillasMap instanceof Map ? asignacionesManillasMap.get(normalizarCodigoManilla(cod)) : null;
          return obtenerClasificacionManilla(m, asig).disponible;
        })
        .map(m => String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim())
        .filter(Boolean)
        .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al consultar manillas libres:', err);
    }
  }
  return [];
}

async function prepararManillasParaCheckIn() {
  manillasDisponiblesCache = await obtenerManillasDisponibles();
}

async function refrescarCacheInventarioCheckIn() {
  try {
    const [resBol, resMan] = await Promise.all([
      authFetch(`${API_URL}/inventario/boletas?_=${Date.now()}`, { cache: 'no-store' }),
      authFetch(`${API_URL}/inventario/manillas?_=${Date.now()}`, { cache: 'no-store' })
    ]);

    inventarioBoletasCache = resBol.ok ? await resBol.json() : [];
    inventarioManillasCache = resMan.ok ? await resMan.json() : [];
    manillasDetalleCache = inventarioManillasCache;
  } catch {
    inventarioBoletasCache = [];
    inventarioManillasCache = [];
  }
}

function evaluarEstadoManillaEnVivo(codigo) {
  const limpio = String(codigo || '').trim().toLowerCase();
  if (!limpio) {
    return { estado: 'vacio', texto: 'Sin ingresar', color: '#64748b' };
  }

  const asig = asignacionesManillasMap instanceof Map ? asignacionesManillasMap.get(normalizarCodigoManilla(limpio)) : null;
  const manilla = (inventarioManillasCache || []).find(
    m => String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim().toLowerCase() === limpio
  );

  if (!manilla && !asig) {
    return { estado: 'no_existe', texto: 'No existe', color: '#dc2626' };
  }

  const clasif = obtenerClasificacionManilla(manilla, asig);
  if (clasif.disponible) {
    return { estado: 'libre', texto: 'Libre', color: PALETA_PANEL.exito };
  }

  return { estado: clasif.clave, texto: clasif.etiqueta, color: '#dc2626' };
}

function evaluarEstadoBoletaEnVivo(numeroBoleta, habitacionId) {
  const limpio = String(numeroBoleta || '').trim().toLowerCase();
  if (!limpio) {
    return { estado: 'vacio', texto: 'Sin ingresar', color: '#64748b' };
  }

  const matches = (inventarioBoletasCache || []).filter(
    b => String(b.numero_boleta || '').trim().toLowerCase() === limpio
  );

  if (!matches.length) {
    return { estado: 'no_existe', texto: 'No existe', color: '#dc2626' };
  }

  const delApto = matches.find(b => String(b.habitacion_id) === String(habitacionId));
  if (!delApto) {
    const aptoReal = matches[0].numero_habitacion ? `Apto ${matches[0].numero_habitacion}` : `ID ${matches[0].habitacion_id}`;
    return { estado: 'otro_apto', texto: `Pertenece a ${aptoReal}`, color: '#d97706' };
  }

  if (delApto.usada) {
    return { estado: 'usada', texto: 'Ya asignada / Usada', color: '#dc2626' };
  }

  return { estado: 'libre', texto: 'Libre / Válida', color: PALETA_PANEL.exito };
}

function actualizarIndicadorCupoAcompanantes() {
  const totalAcomp = document.querySelectorAll('#contenedor-acompanantes > div').length;
  const totalPersonas = 1 + totalAcomp;
  const roomId = document.getElementById('checkin-op-room-id')?.value || '';
  const room = (allRooms || []).find(r => String(r.id ?? r._id) === String(roomId));
  const capacidad = obtenerCapacidadSugeridaHabitacion(room);
  const superaCupo = totalPersonas > capacidad;

  const banner = document.getElementById('cupo-acompanantes-banner');
  const textoEl = document.getElementById('indicador-cupo-huespedes');

  if (textoEl) {
    textoEl.innerHTML = `
      👥 Huéspedes en registro: <strong style="color:${superaCupo ? '#dc2626' : PALETA_PANEL.primario};">${totalPersonas}</strong>
      (1 titular + ${totalAcomp} acompañante${totalAcomp === 1 ? '' : 's'}) ·
      Capacidad sugerida: <strong>${capacidad}</strong>
      ${superaCupo ? '<span style="background:#fee2e2; color:#b91c1c; padding:2px 8px; border-radius:10px; font-weight:bold; margin-left:6px;">⚠️ Supera capacidad sugerida</span>' : ''}
    `;
  }

  if (banner) {
    banner.style.background = superaCupo ? '#fef2f2' : PALETA_PANEL.superficie;
    banner.style.borderColor = superaCupo ? '#fca5a5' : '#e2e8f0';
  }
}

function actualizarValidacionesVisualesCheckIn() {
  const manillaInput = document.getElementById('checkin-op-manilla');
  const boletaInput = document.getElementById('checkin-op-boleta');
  const roomId = document.getElementById('checkin-op-room-id')?.value || '';

  const spanMan = document.getElementById('estado-manilla-titular');
  if (spanMan && manillaInput) {
    const resM = evaluarEstadoManillaEnVivo(manillaInput.value);
    spanMan.innerHTML = `📿 Manilla titular: <strong style="color:${resM.color};">${escapeHtml(resM.texto)}</strong>`;
    manillaInput.style.borderColor = resM.color;
  }

  const spanBol = document.getElementById('estado-boleta-checkin');
  if (spanBol && boletaInput) {
    const resB = evaluarEstadoBoletaEnVivo(boletaInput.value, roomId);
    spanBol.innerHTML = `🎟️ Boleta: <strong style="color:${resB.color};">${escapeHtml(resB.texto)}</strong>`;
    boletaInput.style.borderColor = resB.color;
  }

  document.querySelectorAll('#contenedor-acompanantes > div').forEach(fila => {
    const inp = fila.querySelector('.acomp-manilla');
    if (!inp) return;
    const resA = evaluarEstadoManillaEnVivo(inp.value);
    inp.style.borderColor = resA.color;
    inp.title = `Estado manilla: ${resA.texto}`;
  });

  actualizarIndicadorCupoAcompanantes();
}

function verFotoPreviewActual(tipo) {
  if (tipo === 'titular') {
    const foto = document.getElementById('checkin-op-foto-input')?.value || '';
    if (!foto) {
      if (confirm('El titular aún no tiene foto capturada. ¿Deseas abrir la cámara ahora?')) {
        abrirModalCamara('titular');
      }
      return;
    }
    verFotoCompleta(foto);
  }
}

function verFotoUltimoAcompanante(modo = 'ver') {
  const filas = Array.from(document.querySelectorAll('#contenedor-acompanantes > div'));
  if (!filas.length) {
    alert('No hay acompañantes agregados en este registro.');
    return;
  }
  const ultimaFila = filas[filas.length - 1];
  if (modo === 'retomar') {
    abrirModalCamara('acomp', ultimaFila.id);
    return;
  }
  const foto = ultimaFila.querySelector('.acomp-foto-input')?.value || '';
  if (!foto) {
    if (confirm('Este acompañante aún no tiene foto. ¿Deseas tomarla con la cámara?')) {
      abrirModalCamara('acomp', ultimaFila.id);
    }
    return;
  }
  verFotoCompleta(foto);
}

async function verificarBoletaParaHabitacion(numeroBoleta, habitacionId) {
  try {
    const res = await authFetch(`${API_URL}/inventario/boletas?_=${Date.now()}`, {
      cache: 'no-store'
    });
    if (!res.ok) return { valida: true };

    const boletas = await res.json();
    if (!Array.isArray(boletas)) return { valida: true };

    const coincidencias = boletas.filter(
      b => String(b.numero_boleta || '').trim().toLowerCase() === String(numeroBoleta).trim().toLowerCase()
    );

    if (coincidencias.length === 0) {
      return {
        valida: false,
        mensaje: `La boleta #${numeroBoleta} no existe en el inventario de este edificio.`
      };
    }

    const delApto = coincidencias.find(b => String(b.habitacion_id) === String(habitacionId));
    if (!delApto) {
      const otroApto = coincidencias[0].numero_habitacion || `ID ${coincidencias[0].habitacion_id}`;
      return {
        valida: false,
        mensaje: `La boleta #${numeroBoleta} pertenece al Apto ${otroApto}, no al apartamento seleccionado.`
      };
    }

    if (delApto.usada) {
      return {
        valida: false,
        mensaje: `La boleta #${numeroBoleta} ya fue utilizada previamente y no puede volver a usarse.`
      };
    }

    return { valida: true };
  } catch {
    return { valida: true };
  }
}

async function agregarFilaAcompanante(nom1 = '', nom2 = '', ap1 = '', ap2 = '', doc = '', manilla = '', pais = 'COLOMBIA', ciudad = '', tipoDoc = 'CC', gn = '', fdn = '', rh = '', tel = '') {
  const contenedor = document.getElementById('contenedor-acompanantes');
  if (!contenedor) return;

  if (!manilla) {
    const manillaTitular = (document.getElementById('checkin-op-manilla')?.value || '').trim();
    const asignadasEnForm = Array.from(document.querySelectorAll('.acomp-manilla'))
      .map(i => (i.value || '').trim())
      .filter(Boolean);
    if (manillaTitular) asignadasEnForm.push(manillaTitular);

    const siguienteManilla = manillasDisponiblesCache.find(m => !asignadasEnForm.includes(String(m).trim()));
    manilla = siguienteManilla || '';
  }

  const idFila = 'acomp-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
  const totalFilas = contenedor.children.length + 2;

  const div = document.createElement('div');
  div.id = idFila;
  div.style.cssText = 'display: grid; grid-template-columns: 45px 1.1fr 1.4fr 1.2fr 1.2fr 1.2fr 1.2fr 0.6fr 1.1fr 0.7fr 1.1fr 1fr 1fr 1.1fr auto; gap: 5px; align-items: center; background: #fff; padding: 6px; border-radius: 4px; border: 1px solid #e0e0e0; font-size: 11px; margin-bottom: 6px;';

  div.innerHTML = `
    <div style="background: ${PALETA_PANEL.primario}; color: white; text-align: center; font-weight: bold; padding: 6px 0; border-radius: 4px; font-size: 11px;">${totalFilas}</div>
    <select class="acomp-tipo-doc" style="padding: 5px; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
      <option value="CC" ${tipoDoc === 'CC' ? 'selected' : ''}>CC</option>
      <option value="CC | NUEVO FORMATO" ${tipoDoc === 'CC | NUEVO FORMATO' ? 'selected' : ''}>CC | NUEVO FORMATO</option>
      <option value="CE" ${tipoDoc === 'CE' ? 'selected' : ''}>CE</option>
      <option value="PA" ${tipoDoc === 'PA' ? 'selected' : ''}>PA</option>
      <option value="TI" ${tipoDoc === 'TI' ? 'selected' : ''}>TI</option>
      <option value="CD" ${tipoDoc === 'CD' ? 'selected' : ''}>CD</option>
      <option value="DE" ${tipoDoc === 'DE' ? 'selected' : ''}>DE</option>
      <option value="RC" ${tipoDoc === 'RC' ? 'selected' : ''}>RC</option>
    </select>
    <input type="text" class="acomp-doc" value="${escapeHtml(doc)}" oninput="procesarEscaneoCedula(this.value, '${escapeJs(idFila)}')" placeholder="N° Doc / Escáner" required style="padding: 5px; border: 1px solid ${PALETA_PANEL.acento}; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-apellido1" value="${escapeHtml(ap1)}" placeholder="1er Apellido" required style="padding: 5px; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-apellido2" value="${escapeHtml(ap2)}" placeholder="2do Apellido" style="padding: 5px; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-nombre1" value="${escapeHtml(nom1)}" placeholder="1er Nombre" required style="padding: 5px; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-nombre2" value="${escapeHtml(nom2)}" placeholder="2do Nombre" style="padding: 5px; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-gn" value="${escapeHtml(gn)}" placeholder="F/M" maxlength="1" style="padding: 5px; text-align:center; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-fdn" value="${escapeHtml(fdn)}" placeholder="DD/MM/AAAA" style="padding: 5px; text-align:center; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-rh" value="${escapeHtml(rh)}" placeholder="O+" style="padding: 5px; text-align:center; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-pais" value="${escapeHtml(pais)}" placeholder="País" style="padding: 5px; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-ciudad" value="${escapeHtml(ciudad)}" placeholder="Ciudad" style="padding: 5px; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">
    <input type="text" class="acomp-manilla" value="${escapeHtml(manilla)}" placeholder="Manilla" required style="padding: 5px; border: 1px solid ${PALETA_PANEL.acento}; border-radius: 3px; font-size: 11px; font-weight: bold; color: ${PALETA_PANEL.acento};">
    <input type="text" class="acomp-tel" value="${escapeHtml(tel)}" placeholder="Teléfono" style="padding: 5px; border: 1px solid #ccc; border-radius: 3px; font-size: 11px;">

    <input type="hidden" class="acomp-foto-input" value="">
    <button type="button" id="btn-foto-${escapeHtml(idFila)}" onclick="abrirModalCamara('acomp', '${escapeJs(idFila)}')" style="background:${PALETA_PANEL.acento}; color:white; border:none; padding:5px 8px; border-radius:3px; cursor:pointer; font-size:10px; font-weight:bold;" title="Tomar foto">📷</button>

    <button type="button" onclick="document.getElementById('${escapeJs(idFila)}').remove(); actualizarIndicadorCupoAcompanantes();" style="background: #dc3545; color: white; border: none; border-radius: 3px; padding: 5px 8px; cursor: pointer; font-weight: bold;" title="Quitar">✕</button>
  `;

  contenedor.appendChild(div);
  actualizarIndicadorCupoAcompanantes();
}

async function abrirModalRecepcionCheckIn(roomId, huespedPreReserva = '', fIngreso = '', fSalida = '') {
  setElementValue('checkin-op-room-id', roomId);

  const partesNom = (huespedPreReserva || '').trim().split(/\s+/).filter(Boolean);
  setElementValue('checkin-op-nombre1', partesNom[0] || '');
  setElementValue('checkin-op-nombre2', partesNom[1] || '');
  setElementValue('checkin-op-apellido1', partesNom[2] || '');
  setElementValue('checkin-op-apellido2', partesNom[3] || '');

  const hoy = obtenerFechaLocalISO();
  const mananaObj = new Date();
  mananaObj.setDate(mananaObj.getDate() + 1);
  const manana = obtenerFechaLocalISO(mananaObj);
  const fIngresoNorm = fIngreso ? String(fIngreso).split('T')[0] : hoy;
  const fSalidaNorm = fSalida ? String(fSalida).split('T')[0] : manana;
  setElementValue('checkin-op-entrada', fIngresoNorm);
  setElementValue('checkin-op-salida', fSalidaNorm);
  setElementValue('checkin-op-documento', '');
  setElementValue('checkin-op-gn', '');
  setElementValue('checkin-op-fdn', '');
  setElementValue('checkin-op-rh', '');
  setElementValue('checkin-op-pais', 'COLOMBIA');
  setElementValue('checkin-op-ciudad', '');
  setElementValue('checkin-op-telefono', '');
  setElementValue('checkin-op-boleta', '');
  setElementValue('checkin-op-placa', '');
  setElementValue('checkin-op-obs', '');
  setElementValue('checkin-op-foto-input', '');

  const btnFotoTitular = document.getElementById('btn-foto-titular');
  if (btnFotoTitular) {
    btnFotoTitular.innerText = '📷';
    btnFotoTitular.style.background = PALETA_PANEL.acento;
  }

  await prepararManillasParaCheckIn();
  await refrescarCacheInventarioCheckIn();

  const manillaTitularInput = document.getElementById('checkin-op-manilla');
  if (manillaTitularInput) {
    manillaTitularInput.value = manillasDisponiblesCache[0] || '';
  }

  const contenedor = document.getElementById('contenedor-acompanantes');
  if (contenedor) {
    contenedor.innerHTML = '';
  }

  const manInput = document.getElementById('checkin-op-manilla');
  const bolInput = document.getElementById('checkin-op-boleta');
  const acompCont = document.getElementById('contenedor-acompanantes');

  if (manInput && !manInput.dataset.liveBound) {
    manInput.dataset.liveBound = '1';
    manInput.addEventListener('input', actualizarValidacionesVisualesCheckIn);
  }
  if (bolInput && !bolInput.dataset.liveBound) {
    bolInput.dataset.liveBound = '1';
    bolInput.addEventListener('input', actualizarValidacionesVisualesCheckIn);
  }
  if (acompCont && !acompCont.dataset.liveBound) {
    acompCont.dataset.liveBound = '1';
    acompCont.addEventListener('input', actualizarValidacionesVisualesCheckIn);
  }

  actualizarValidacionesVisualesCheckIn();

  const modal = document.getElementById('recepcion-checkin-modal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function closeRecepcionCheckInModal() {
  const modal = document.getElementById('recepcion-checkin-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
}

function realizarCheckIn(id) {
  abrirModalRecepcionCheckIn(id);
}

function confirmarIngresoHuesped(id) {
  const habitacion = allRooms.find(r => String(r.id ?? r._id) === String(id));
  const huesped = habitacion ? (habitacion.proximo_huesped || '') : '';
  const fIngreso = habitacion ? (habitacion.fecha_ingreso || '') : '';
  const fSalida = habitacion ? (habitacion.fecha_salida || '') : '';

  abrirModalRecepcionCheckIn(id, huesped, fIngreso, fSalida);
}

function getBuildingEmailDomain() {
  const edificioNombre = (localStorage.getItem('edificio_nombre') || 'edificio').toLowerCase();
  const slug = edificioNombre.replace(/[^a-z0-9]/g, '');
  return `${slug || 'edificio'}.com`;
}

async function guardarCheckInOficial(event) {
  event.preventDefault();

  await ejecutarConBloqueoBoton(event, '⏳ Procesando Check-In...', async () => {
    const getVal = (id) => {
      const el = document.getElementById(id);
      return el ? el.value : '';
    };

    const habitacion_id = getVal('checkin-op-room-id');

    const nom1 = getVal('checkin-op-nombre1');
    const nom2 = getVal('checkin-op-nombre2');
    const ap1 = getVal('checkin-op-apellido1');
    const ap2 = getVal('checkin-op-apellido2');

    const nombreCompleto = `${nom1} ${nom2} ${ap1} ${ap2}`.replace(/\s+/g, ' ').trim();
    const tipo_documento_titular = getVal('checkin-op-tipo-doc') || 'CC';
    const documento = getVal('checkin-op-documento');
    const manilla_titular = (getVal('checkin-op-manilla') || '').trim();
    const foto_titular = getVal('checkin-op-foto-input');
    const telefono = getVal('checkin-op-telefono');
    const fecha_entrada = getVal('checkin-op-entrada');
    const fecha_salida = getVal('checkin-op-salida');
    const boleta = getVal('checkin-op-boleta');
    const vehiculo = getVal('checkin-op-vehiculo') || 'NO';
    const placa = getVal('checkin-op-placa');
    const observaciones = getVal('checkin-op-obs');
    const email = `huesped_${documento}@${getBuildingEmailDomain()}`;

    const boletaLimpia = (boleta || '').trim();
    if (!boletaLimpia) {
      alert('El número de boleta es obligatorio para realizar el Check-In.');
      document.getElementById('checkin-op-boleta')?.focus();
      return;
    }

    if (!isValidDateRange(fecha_entrada, fecha_salida)) {
      alert('Ingresa fechas válidas y asegúrate de que la fecha de salida sea posterior a la fecha de entrada.');
      document.getElementById('checkin-op-salida')?.focus();
      return;
    }

    const filasAcompanantes = document.querySelectorAll('#contenedor-acompanantes > div');
    const acompanantes = [];
    const manillasUsadasEnRegistro = new Set();

    if (manilla_titular) {
      manillasUsadasEnRegistro.add(manilla_titular.toLowerCase());
    }

    for (const fila of filasAcompanantes) {
      const aTipoDoc = fila.querySelector('.acomp-tipo-doc')?.value || 'CC';
      const aDoc = fila.querySelector('.acomp-doc')?.value || '';
      const aManilla = (fila.querySelector('.acomp-manilla')?.value || '').trim();
      const aPais = fila.querySelector('.acomp-pais')?.value || 'COLOMBIA';
      const aCiudad = fila.querySelector('.acomp-ciudad')?.value || '';
      const aNom1 = fila.querySelector('.acomp-nombre1')?.value || '';
      const aNom2 = fila.querySelector('.acomp-nombre2')?.value || '';
      const aAp1 = fila.querySelector('.acomp-apellido1')?.value || '';
      const aAp2 = fila.querySelector('.acomp-apellido2')?.value || '';
      const aGn = fila.querySelector('.acomp-gn')?.value || '';
      const aFdn = fila.querySelector('.acomp-fdn')?.value || '';
      const aRh = fila.querySelector('.acomp-rh')?.value || '';
      const aTel = fila.querySelector('.acomp-tel')?.value || '';
      const aFoto = fila.querySelector('.acomp-foto-input')?.value || '';

      const aNombresComp = `${aNom1} ${aNom2}`.trim();
      const aApellidosComp = `${aAp1} ${aAp2}`.trim();

      if (aManilla) {
        const claveManilla = aManilla.toLowerCase();
        if (manillasUsadasEnRegistro.has(claveManilla)) {
          alert(`La manilla #${aManilla} está duplicada dentro de este mismo registro. Asigna una manilla distinta a cada persona.`);
          fila.querySelector('.acomp-manilla')?.focus();
          return;
        }
        manillasUsadasEnRegistro.add(claveManilla);
      }

      if (aNom1 && aManilla) {
        acompanantes.push({
          tipo_documento: aTipoDoc,
          documento: aDoc,
          manilla: aManilla,
          pais: aPais,
          ciudad: aCiudad,
          primer_nombre: aNom1,
          segundo_nombre: aNom2,
          primer_apellido: aAp1,
          segundo_apellido: aAp2,
          nombres: aNombresComp,
          apellidos: aApellidosComp,
          genero: aGn,
          fecha_nacimiento: aFdn,
          rh: aRh,
          telefono: aTel,
          foto: aFoto
        });
      }
    }

    const roomObj = (allRooms || []).find(r => String(r.id ?? r._id) === String(habitacion_id));
    const capSugerida = obtenerCapacidadSugeridaHabitacion(roomObj);
    const totalRegistro = 1 + acompanantes.length;
    if (totalRegistro > capSugerida) {
      const continuar = confirm(
        `Aviso de cupo: este registro incluye ${totalRegistro} huéspedes y la capacidad sugerida del inmueble es ${capSugerida}. ¿Deseas continuar de todos modos?`
      );
      if (!continuar) return;
    }

    const validacionBoleta = await verificarBoletaParaHabitacion(boletaLimpia, habitacion_id);
    if (!validacionBoleta.valida) {
      alert(validacionBoleta.mensaje);
      document.getElementById('checkin-op-boleta')?.focus();
      return;
    }

    try {
      const resCliente = await authFetch(`${API_URL}/clientes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre: nombreCompleto, email, telefono, documento, tipo_documento: tipo_documento_titular })
      });

      const dataCliente = await resCliente.json().catch(() => ({}));
      let cliente_id = null;

      if (resCliente.ok) {
        cliente_id = dataCliente.id ||
                     (dataCliente.cliente && dataCliente.cliente.id) ||
                     (dataCliente.data && dataCliente.data.id);
      } else {
        alert('Error al procesar el cliente: ' + (dataCliente.error || dataCliente.mensaje || 'Error desconocido'));
        return;
      }

      const payloadReserva = {
        habitacion_id,
        cliente_id,
        fecha_entrada,
        fecha_salida,
        estado: 'ocupada',
        boleta: boletaLimpia,
        vehiculo,
        placa,
        observaciones,
        manilla_titular,
        tipo_documento_titular,
        foto_titular,
        huespedes_detalle: acompanantes
      };

      const resReserva = await authFetch(`${API_URL}/reservas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payloadReserva)
      });

      if (!resReserva.ok) {
        const errRes = await resReserva.json().catch(() => ({}));
        alert('Error al registrar la reserva: ' + (errRes.error || errRes.mensaje || 'Error desconocido'));
        return;
      }

      await authFetch(`${API_URL}/habitaciones/${habitacion_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          estado: 'Ocupada',
          proximo_huesped: null,
          fecha_ingreso: null,
          fecha_salida: null
        })
      });

      alert('¡Check-In completado exitosamente! Titular, acompañantes y manillas asignados correctamente.');
      closeRecepcionCheckInModal();
      loadedSections.delete('inventario');
      loadRooms();
      loadHistorialReservas();
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        console.error('Error al procesar Check-In:', err);
        alert('Ocurrió un error de conexión al procesar el Check-In oficial.');
      }
    }
  });
}

function calcularEdadDesdeDDMMAAAA(fdnStr) {
  if (!fdnStr || !fdnStr.includes('/')) return '';
  const partes = fdnStr.split('/').map(Number);
  const [dd, mm, yyyy] = partes;
  if (!dd || !mm || !yyyy || yyyy < 1900 || yyyy > 2100) return '';
  const hoy = new Date();
  let edad = hoy.getFullYear() - yyyy;
  const mesDiff = (hoy.getMonth() + 1) - mm;
  if (mesDiff < 0 || (mesDiff === 0 && hoy.getDate() < dd)) {
    edad--;
  }
  return edad >= 0 && edad <= 120 ? String(edad) : '';
}

function asegurarCamposCompletosNuevoAcompanante() {
  const form = document.getElementById('form-nuevo-acompanante');
  if (!form || document.getElementById('add-acomp-gn')) return;

  const submitBtn = form.querySelector('button[type="submit"], input[type="submit"]');
  const extraBox = document.createElement('div');
  extraBox.id = 'add-acomp-campos-extra';
  extraBox.style.cssText =
    `display:grid; grid-template-columns:repeat(auto-fit, minmax(120px, 1fr)); gap:8px; margin-top:10px; margin-bottom:12px; padding:10px; background:${PALETA_PANEL.superficie}; border:1px solid #e2e8f0; border-radius:6px;`;

  extraBox.innerHTML = `
    <div>
      <label style="display:block; font-size:11px; font-weight:bold; color:#334155; margin-bottom:3px;">GN (F/M):</label>
      <input type="text" id="add-acomp-gn" maxlength="1" placeholder="F/M" style="width:100%; padding:6px; border:1px solid ${PALETA_PANEL.borde}; border-radius:4px; text-transform:uppercase; font-size:12px;">
    </div>
    <div>
      <label style="display:block; font-size:11px; font-weight:bold; color:#334155; margin-bottom:3px;">Fecha Nac. (FDN):</label>
      <input type="text" id="add-acomp-fdn" placeholder="DD/MM/AAAA" style="width:100%; padding:6px; border:1px solid ${PALETA_PANEL.borde}; border-radius:4px; font-size:12px;">
    </div>
    <div>
      <label style="display:block; font-size:11px; font-weight:bold; color:#334155; margin-bottom:3px;">RH:</label>
      <input type="text" id="add-acomp-rh" placeholder="O+" style="width:100%; padding:6px; border:1px solid ${PALETA_PANEL.borde}; border-radius:4px; text-transform:uppercase; font-size:12px;">
    </div>
    <div>
      <label style="display:block; font-size:11px; font-weight:bold; color:#334155; margin-bottom:3px;">Teléfono:</label>
      <input type="text" id="add-acomp-tel" placeholder="Teléfono" style="width:100%; padding:6px; border:1px solid ${PALETA_PANEL.borde}; border-radius:4px; font-size:12px;">
    </div>
  `;

  if (submitBtn && submitBtn.parentElement) {
    submitBtn.parentElement.insertBefore(extraBox, submitBtn);
  } else {
    form.appendChild(extraBox);
  }

  const fdnInput = document.getElementById('add-acomp-fdn');
  if (fdnInput) {
    fdnInput.addEventListener('input', () => {
      const edadCalc = calcularEdadDesdeDDMMAAAA(fdnInput.value.trim());
      if (edadCalc !== '') {
        setElementValue('add-acomp-edad', edadCalc);
      }
    });
  }
}

function obtenerInfoCupoReserva(reservaId, cantidadAcompBackend = null) {
  const reserva = (allReservas || []).find(r => String(r.id) === String(reservaId));
  const room = (allRooms || []).find(
    r =>
      (reserva && r.habitacion_id && String(r.id ?? r._id) === String(reserva.habitacion_id)) ||
      (reserva && r.habitacion_numero && String(r.numero || r.room_number || '').trim().toLowerCase() === String(reserva.habitacion_numero || '').trim().toLowerCase())
  );

  const capacidadMaxima = obtenerCapacidadSugeridaHabitacion(room);
  const tieneTitular = reserva ? 1 : 0;
  const acompCount =
    typeof cantidadAcompBackend === 'number'
      ? cantidadAcompBackend
      : (Array.isArray(reserva?.huespedes_detalle)
          ? reserva.huespedes_detalle.length
          : Number(reserva?.total_acompanantes || reserva?.acompanantes_count || 0));

  const totalActual = tieneTitular + Math.max(0, acompCount);

  return {
    reserva,
    room,
    capacidadMaxima,
    totalActual,
    cupoLleno: totalActual >= capacidadMaxima
  };
}

function actualizarEstadoFormularioAcompanantePorCupo(totalActual, capacidadMaxima) {
  const form = document.getElementById('form-nuevo-acompanante');
  if (!form) return;

  const submitBtn = form.querySelector('button[type="submit"], input[type="submit"]');
  const lleno = totalActual >= capacidadMaxima;

  if (submitBtn) {
    submitBtn.disabled = lleno;
    submitBtn.style.opacity = lleno ? '0.5' : '';
    submitBtn.style.cursor = lleno ? 'not-allowed' : 'pointer';
    submitBtn.title = lleno
      ? `Cupo máximo alcanzado (${totalActual}/${capacidadMaxima})`
      : 'Asignar manilla y registrar acompañante';
  }
}

async function abrirModalGestionAcompanantes(reservaId, numeroApto) {
  setElementValue('acomp-reserva-id', reservaId);
  setElementText('acomp-modal-title', `👥 Gestión de Acompañantes & Manillas - Apto ${numeroApto}`);
  const formAcomp = document.getElementById('form-nuevo-acompanante');
  if (formAcomp) formAcomp.reset();

  asegurarCamposCompletosNuevoAcompanante();

  setElementValue('add-acomp-pais', 'COLOMBIA');
  setElementValue('add-acomp-foto-input', '');

  const btnFotoAdd = document.getElementById('btn-foto-nuevo-acomp');
  if (btnFotoAdd) {
    btnFotoAdd.innerText = '📷 Tomar Foto';
    btnFotoAdd.style.background = PALETA_PANEL.acento;
  }

  const libres = await obtenerManillasDisponibles();
  setElementValue('add-acomp-manilla', libres[0] || '');

  await cargarOcupantesActuales(reservaId);

  const modal = document.getElementById('gestion-acompanantes-modal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function closeGestionAcompanantesModal() {
  const modal = document.getElementById('gestion-acompanantes-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.style.display = 'none';
}

async function cargarOcupantesActuales(reservaId) {
  const tbody = document.getElementById('tabla-ocupantes-actuales');
  if (!tbody) return;

  tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 15px; color: #666;">Cargando ocupantes...</td></tr>';

  const reserva = allReservas.find(r => String(r.id) === String(reservaId));
  let filaTitular = '';

  if (reserva) {
    const nombreTitular = reserva.cliente_nombre || reserva.huesped_nombre || 'Titular sin nombre';
    const tipoDocTitular = reserva.tipo_documento_titular || reserva.cliente_tipo_documento || 'CC';
    const docTitular = reserva.cliente_documento || reserva.documento || 'N/A';
    const manillaTitular = reserva.manilla_titular || 'N/A';
    const telTitular = reserva.cliente_telefono || reserva.telefono || '';
    const extraInfo = [
      telTitular ? `Tel: ${escapeHtml(telTitular)}` : '',
      reserva.boleta ? `Boleta: ${escapeHtml(reserva.boleta)}` : '',
      reserva.vehiculo === 'SI' ? `Vehículo${reserva.placa ? ` (${escapeHtml(reserva.placa)})` : ''}` : ''
    ].filter(Boolean).join(' · ');

    const fotoTitularHtml = reserva.foto_titular
      ? `<img src="${escapeHtml(reserva.foto_titular)}" onclick="verFotoCompleta('${escapeJs(reserva.foto_titular)}')" style="width:38px; height:38px; border-radius:50%; object-fit:cover; border:2px solid ${PALETA_PANEL.exito}; cursor:pointer;" title="Clic para ampliar foto del titular">`
      : '<span style="color:#999; font-size:11px;">Sin foto</span>';

    filaTitular = `
      <tr style="background: #f0fdf4;">
        <td>
          <span style="background:${PALETA_PANEL.exito}; color:white; padding:2px 6px; border-radius:4px; font-size:10px; font-weight:bold; display:inline-block; margin-bottom:2px;">👑 TITULAR</span><br>
          <strong>${escapeHtml(tipoDocTitular)} ${escapeHtml(docTitular)}</strong>
        </td>
        <td><strong style="color: ${PALETA_PANEL.exito};">📿 #${escapeHtml(manillaTitular)}</strong></td>
        <td>
          <strong>${escapeHtml(nombreTitular)}</strong>
          ${extraInfo ? `<br><small style="color:#555;">${extraInfo}</small>` : ''}
        </td>
        <td>—</td>
        <td>${escapeHtml(reserva.cliente_pais || 'COLOMBIA')}</td>
        <td>${fotoTitularHtml}</td>
      </tr>
    `;
  }

  try {
    const res = await authFetch(`${API_URL}/reservas/${reservaId}/acompanantes?_=${Date.now()}`, {
      cache: 'no-store'
    });

    if (res.ok) {
      const ocupantes = await res.json();

      if ((!ocupantes || ocupantes.length === 0) && !filaTitular) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 15px; color: #666;">No hay ocupantes registrados.</td></tr>';
        actualizarEstadoFormularioAcompanantePorCupo(0, 4);
        return;
      }

      const filasAcomp = (ocupantes || []).map(o => {
        const fotoMini = o.foto
          ? `<img src="${escapeHtml(o.foto)}" onclick="verFotoCompleta('${escapeJs(o.foto)}')" style="width:35px; height:35px; border-radius:50%; object-fit:cover; border:2px solid ${PALETA_PANEL.acento}; cursor:pointer;" title="Clic para ampliar foto">`
          : '<span style="color:#999; font-size:11px;">Sin foto</span>';

        return `
          <tr>
            <td><strong>${escapeHtml(o.tipo_documento || 'CC')} ${escapeHtml(o.documento || 'N/A')}</strong></td>
            <td><strong style="color: ${PALETA_PANEL.acento};">📿 #${escapeHtml(o.codigo_manilla || o.manilla || 'N/A')}</strong></td>
            <td>${escapeHtml(o.nombres || '')} ${escapeHtml(o.apellidos || '')}</td>
            <td>${escapeHtml(o.edad || 'N/A')}</td>
            <td>${escapeHtml(o.pais || 'COLOMBIA')} (${escapeHtml(o.ciudad || '-')})</td>
            <td>${fotoMini}</td>
          </tr>
        `;
      }).join('');

      tbody.innerHTML = filaTitular + filasAcomp;

      const resumenEl = document.getElementById('modal-acomp-cupo-resumen');
      if (resumenEl && reserva) {
        const room = (allRooms || []).find(
          r => String(r.id ?? r._id) === String(reserva.habitacion_id) ||
               String(r.numero || r.room_number || '').trim().toLowerCase() === String(reserva.habitacion_numero || '').trim().toLowerCase()
        );
        const cap = obtenerCapacidadSugeridaHabitacion(room);
        const acompLista = Array.isArray(ocupantes) ? ocupantes : [];
        const totalActual = (filaTitular ? 1 : 0) + acompLista.length;
        const excede = totalActual > cap;

        reserva.huespedes_detalle = acompLista;
        reserva.total_acompanantes = acompLista.length;

        resumenEl.innerHTML = `<span class="${excede ? 'cupo-badge cupo-alerta' : 'cupo-badge cupo-ok'}">${excede ? '⚠️' : '👥'} Ocupantes: ${totalActual} / ${cap}</span>`;
        actualizarEstadoFormularioAcompanantePorCupo(totalActual, cap);
      }
    } else {
      tbody.innerHTML = filaTitular || '<tr><td colspan="6" style="text-align: center; padding: 15px; color: #e53e3e;">No se pudo cargar la lista de acompañantes.</td></tr>';
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al obtener acompañantes:', err);
      tbody.innerHTML = filaTitular || '<tr><td colspan="6" style="text-align: center; padding: 15px; color: #e53e3e;">Error de conexión con el servidor.</td></tr>';
    }
  }
}

async function guardarNuevoAcompananteExistente(event) {
  event.preventDefault();
  asegurarCamposCompletosNuevoAcompanante();

  await ejecutarConBloqueoBoton(event, 'Agregando...', async () => {
    const reserva_id = document.getElementById('acomp-reserva-id').value;

    const infoCupo = obtenerInfoCupoReserva(reserva_id);
    if (infoCupo.totalActual + 1 > infoCupo.capacidadMaxima) {
      alert(
        `No se pueden agregar más acompañantes: este inmueble permite máximo ${infoCupo.capacidadMaxima} ocupantes y ya hay ${infoCupo.totalActual} registrados.`
      );
      actualizarEstadoFormularioAcompanantePorCupo(infoCupo.totalActual, infoCupo.capacidadMaxima);
      return;
    }

    const getVal = (id) => {
      const el = document.getElementById(id);
      return el ? el.value : '';
    };

    const nom1 = getVal('add-acomp-nombre1').trim();
    const nom2 = getVal('add-acomp-nombre2').trim();
    const ap1 = getVal('add-acomp-apellido1').trim();
    const ap2 = getVal('add-acomp-apellido2').trim();
    const fdn = getVal('add-acomp-fdn').trim();
    const edadIngresada = getVal('add-acomp-edad').trim();
    const edadFinal = edadIngresada || calcularEdadDesdeDDMMAAAA(fdn);

    const payload = {
      tipo_documento: getVal('add-acomp-tipo-doc') || 'CC',
      primer_nombre: nom1,
      segundo_nombre: nom2 || null,
      primer_apellido: ap1,
      segundo_apellido: ap2 || null,
      nombres: `${nom1} ${nom2}`.trim(),
      apellidos: `${ap1} ${ap2}`.trim(),
      documento: getVal('add-acomp-doc').trim(),
      manilla: getVal('add-acomp-manilla').trim(),
      genero: getVal('add-acomp-gn').trim().toUpperCase() || null,
      fecha_nacimiento: fdn || null,
      rh: getVal('add-acomp-rh').trim().toUpperCase() || null,
      telefono: getVal('add-acomp-tel').trim() || null,
      edad: edadFinal,
      pais: getVal('add-acomp-pais') || 'COLOMBIA',
      ciudad: getVal('add-acomp-ciudad').trim(),
      foto: getVal('add-acomp-foto-input')
    };

    try {
      const res = await authFetch(`${API_URL}/reservas/${reserva_id}/acompanantes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        alert('¡Acompañante agregado y manilla asignada con éxito!');
        document.getElementById('form-nuevo-acompanante').reset();

        setElementValue('add-acomp-pais', 'COLOMBIA');
        setElementValue('add-acomp-foto-input', '');

        await cargarOcupantesActuales(reserva_id);
        const libres = await obtenerManillasDisponibles();

        setElementValue('add-acomp-manilla', libres[0] || '');

        loadHistorialReservas();
      } else {
        const errData = await res.json();
        alert('Error: ' + (errData.error || errData.mensaje || 'No se pudo agregar el acompañante'));
      }
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        console.error('Error al agregar acompañante:', err);
        alert('Error de conexión con el servidor.');
      }
    }
  });
}

function abrirModalCamara(tipo, idFila = '') {
  if (tipo === 'titular') {
    activePhotoInputTarget = document.getElementById('checkin-op-foto-input');
    activePhotoButtonTarget = document.getElementById('btn-foto-titular');
  } else if (tipo === 'nuevo-acomp') {
    activePhotoInputTarget = document.getElementById('add-acomp-foto-input');
    activePhotoButtonTarget = document.getElementById('btn-foto-nuevo-acomp');
  } else if (tipo === 'acomp') {
    const fila = document.getElementById(idFila);
    if (fila) {
      activePhotoInputTarget = fila.querySelector('.acomp-foto-input');
      activePhotoButtonTarget = fila.querySelector(`#btn-foto-${idFila}`);
    }
  } else if (tipo === 'personal-emp') {
    activePhotoInputTarget = document.getElementById('emp-foto-input');
    activePhotoButtonTarget = document.getElementById('btn-foto-emp');
  } else if (tipo === 'personal-vis') {
    activePhotoInputTarget = document.getElementById('vis-foto-input');
    activePhotoButtonTarget = document.getElementById('btn-foto-vis');
  }

  let modalCam = document.getElementById('modal-camara-captura');
  if (!modalCam) {
    modalCam = document.createElement('div');
    modalCam.id = 'modal-camara-captura';
    modalCam.style.cssText = `position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(15, 41, 74, 0.78); display:flex; justify-content:center; align-items:center; z-index:9999; padding:16px;`;
    modalCam.innerHTML = `
      <div style="background:#fff; border:1px solid ${PALETA_PANEL.borde}; border-radius:10px; text-align:center; max-width:420px; width:100%; overflow:hidden; box-shadow:0 16px 32px rgba(15, 41, 74, 0.25);">
        <div style="background:${PALETA_PANEL.primario}; color:#fff; padding:12px 16px; font-weight:bold;">Tomar Fotografía</div>
        <div style="padding:16px; background:${PALETA_PANEL.superficie};">
          <video id="cam-preview" autoplay playsinline style="width:100%; height:250px; background:${PALETA_PANEL.primario}; border-radius:6px; object-fit:cover;"></video>
          <canvas id="cam-canvas" style="display:none;"></canvas>
          <div style="margin-top:14px; display:flex; justify-content:space-around; gap:10px;">
            <button type="button" id="btn-ejecutar-captura" style="background:${PALETA_PANEL.exito}; color:#fff; border:none; padding:8px 15px; border-radius:6px; font-weight:bold; cursor:pointer; flex:1;">📸 Capturar</button>
            <button type="button" id="btn-cerrar-camara" style="background:${PALETA_PANEL.acento}; color:#fff; border:none; padding:8px 15px; border-radius:6px; font-weight:bold; cursor:pointer; flex:1;">❌ Cancelar</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalCam);
    document.getElementById('btn-ejecutar-captura')?.addEventListener('click', capturarFotoReal);
    document.getElementById('btn-cerrar-camara')?.addEventListener('click', cerrarModalCamara);
  } else {
    modalCam.style.display = 'flex';
  }

  currentVideoElement = document.getElementById('cam-preview');
  currentCanvasElement = document.getElementById('cam-canvas');

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    alert('Este navegador no soporta acceso a la cámara.');
    cerrarModalCamara();
    return;
  }

  navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false
  })
    .then(stream => {
      mediaStream = stream;
      if (currentVideoElement) {
        currentVideoElement.srcObject = stream;
      }
    })
    .catch(err => {
      alert('No se pudo acceder a la cámara: ' + err.message);
      cerrarModalCamara();
    });
}

function capturarFotoReal() {
  if (!currentVideoElement || !currentCanvasElement || !activePhotoInputTarget) {
    alert('Error: Elementos de cámara no inicializados correctamente.');
    return;
  }

  const rawW = currentVideoElement.videoWidth || 640;
  const rawH = currentVideoElement.videoHeight || 480;
  const maxW = 640;
  const scale = rawW > maxW ? maxW / rawW : 1;

  const targetW = Math.round(rawW * scale);
  const targetH = Math.round(rawH * scale);

  const context = currentCanvasElement.getContext('2d');
  currentCanvasElement.width = targetW;
  currentCanvasElement.height = targetH;
  context.drawImage(currentVideoElement, 0, 0, targetW, targetH);

  const dataURL = currentCanvasElement.toDataURL('image/jpeg', 0.65);
  activePhotoInputTarget.value = dataURL;

  if (activePhotoButtonTarget) {
    activePhotoButtonTarget.innerText = '✅ Foto Lista';
    activePhotoButtonTarget.style.background = PALETA_PANEL.exito;
  }

  cerrarModalCamara();
}

function cerrarModalCamara() {
  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
  }
  if (currentVideoElement) {
    currentVideoElement.srcObject = null;
  }
  const modalCam = document.getElementById('modal-camara-captura');
  if (modalCam) {
    modalCam.style.display = 'none';
  }
}

async function cargarSelectHabitaciones() {
  const select = document.getElementById('input-boleta-habitacion-id');
  if (!select) return;

  const edificioId = localStorage.getItem('edificio_id');
  select.innerHTML = '<option value="">Seleccione un apartamento...</option>';

  if (!edificioId) return;

  try {
    const queryParams = new URLSearchParams({
      limit: '500',
      edificio_id: edificioId
    });

    const res = await authFetch(`${API_URL}/habitaciones?${queryParams.toString()}`);

    if (res.ok) {
      const data = await res.json();
      let rooms = Array.isArray(data) ? data : (data.habitaciones || data.data || []);

      rooms = rooms.filter(r => String(r.edificio_id ?? '') === String(edificioId));

      select.innerHTML = ['<option value="">Seleccione un apartamento...</option>'].concat(
        rooms.map(r => {
          const rId = r.id || r._id;
          const rNum = r.numero || r.room_number || 'S/N';
          const etiqueta = /^apto/i.test(String(rNum).trim()) ? rNum : `Apto ${rNum}`;
          return `<option value="${escapeHtml(rId)}">${escapeHtml(etiqueta)}</option>`;
        })
      ).join('');
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar habitaciones:', err);
    }
  }
}

async function registrarBoletasMasivas(event) {
  event.preventDefault();
  await ejecutarConBloqueoBoton(event, 'Creando boletas...', async () => {
    const habitacion_id = document.getElementById('input-boleta-habitacion-id').value;
    const inicio = parseInt(document.getElementById('input-boleta-inicio').value, 10);
    const fin = parseInt(document.getElementById('input-boleta-fin').value, 10);

    if (Number.isNaN(inicio) || Number.isNaN(fin) || fin < inicio) {
      alert('La boleta final no puede ser menor que la boleta inicial.');
      return;
    }

    try {
      const res = await authFetch(`${API_URL}/inventario/boletas/masivo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ habitacion_id, inicio, fin }),
        cache: 'no-store'
      });

      const data = await res.json();
      if (res.ok) {
        alert(data.mensaje || `¡Se crearon exitosamente ${fin - inicio + 1} boletas de acceso!`);
        document.getElementById('form-boleta').reset();
        await cargarBoletas();
      } else {
        alert('Error: ' + (data.error || data.mensaje || 'No se pudieron crear las boletas'));
      }
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        alert('Error de conexión con el servidor.');
      }
    }
  });
}

async function registrarManillasMasivas(event) {
  event.preventDefault();
  await ejecutarConBloqueoBoton(event, 'Creando manillas...', async () => {
    const inicio = parseInt(document.getElementById('input-manilla-inicio').value, 10);
    const fin = parseInt(document.getElementById('input-manilla-fin').value, 10);

    if (Number.isNaN(inicio) || Number.isNaN(fin) || fin < inicio) {
      alert('La manilla final no puede ser menor que la manilla inicial.');
      return;
    }

    const rangoSolicitado = [];
    for (let n = inicio; n <= fin; n++) {
      rangoSolicitado.push(String(n));
    }

    let existentesPrevias = new Set();
    try {
      const resPrev = await authFetch(`${API_URL}/inventario/manillas?_=${Date.now()}`, {
        cache: 'no-store'
      });
      if (resPrev.ok) {
        const prevData = await resPrev.json();
        if (Array.isArray(prevData)) {
          existentesPrevias = new Set(
            prevData.map(m => String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim())
          );
        }
      }
    } catch {
      // Continuar con la respuesta del POST si falla la consulta previa
    }

    const yaExistian = rangoSolicitado.filter(cod => existentesPrevias.has(cod));
    const nuevasEsperadas = rangoSolicitado.filter(cod => !existentesPrevias.has(cod));

    if (yaExistian.length > 0 && nuevasEsperadas.length === 0) {
      const detalle = yaExistian.length === 1
        ? `La manilla #${yaExistian[0]} ya está creada en el inventario.`
        : `Las manillas del rango ${inicio} al ${fin} ya están creadas en el inventario.`;
      alert(`⚠️ ${detalle} No se crearon manillas nuevas.`);
      await cargarManillas();
      return;
    }

    try {
      const res = await authFetch(`${API_URL}/inventario/manillas/masivo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inicio, fin }),
        cache: 'no-store'
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const msgBackend = String(data.mensaje || data.message || '');
        const backendIndicaYaExistian = /ya exist|duplicad|0 manilla/i.test(msgBackend);

        if (backendIndicaYaExistian && nuevasEsperadas.length === 0) {
          alert(`⚠️ La(s) manilla(s) del ${inicio} hasta el ${fin} ya estaban creadas.`);
        } else if (yaExistian.length > 0 && nuevasEsperadas.length > 0) {
          alert(
            `✅ Se crearon ${nuevasEsperadas.length} manilla(s) nueva(s). ` +
            `⚠️ Omitidas por ya existir: ${yaExistian.join(', ')}.`
          );
        } else {
          alert(msgBackend || `¡Se crearon exitosamente ${fin - inicio + 1} manillas en el inventario!`);
        }

        document.getElementById('form-manilla').reset();
        await cargarManillas();
      } else {
        alert('Error: ' + (data.error || data.mensaje || 'No se pudieron registrar las manillas'));
      }
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        alert('Error de conexión con el servidor.');
      }
    }
  });
}

async function cargarInventario() {
  loadedSections.add('inventario');
  await Promise.all([
    cargarBoletas(),
    cargarManillas(),
    cargarSelectHabitaciones()
  ]);
}

async function cargarBoletas() {
  const tbody = document.getElementById('lista-boletas');
  if (!tbody) return;

  try {
    const res = await authFetch(`${API_URL}/inventario/boletas?_=${Date.now()}`, {
      cache: 'no-store'
    });

    if (res.ok) {
      const data = await res.json();

      if (data.length === 0) {
        tbody.innerHTML = `<tr><td colspan="3" style="text-align: center; color: #666; padding: 15px;">No hay boletas registradas.</td></tr>`;
        return;
      }

      tbody.innerHTML = data.map(b => {
        const estadoBadge = b.usada
          ? '<span style="background:#dc3545; color:white; padding:3px 8px; border-radius:12px; font-size:11px; font-weight:bold;">Usada</span>'
          : `<span style="background:${PALETA_PANEL.exito}; color:white; padding:3px 8px; border-radius:12px; font-size:11px; font-weight:bold;">Disponible</span>`;

        const habitacionTexto = b.numero_habitacion ? `Apto ${b.numero_habitacion}` : `ID: ${b.habitacion_id}`;

        return `
          <tr>
            <td><strong>${escapeHtml(b.numero_boleta)}</strong></td>
            <td>${escapeHtml(habitacionTexto)}</td>
            <td>${estadoBadge}</td>
          </tr>
        `;
      }).join('');
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar boletas:', err);
    }
  }
}

// --- FILTROS Y UBICACIÓN DE ASIGNACIÓN DE MANILLAS ---

function extraerFechaManillaIso(m) {
  const raw =
    m.fecha_asignacion ||
    m.asignada_en ||
    m.fecha_creacion ||
    m.creado_en ||
    m.created_at ||
    m.fecha_entrada ||
    '';
  return raw ? String(raw).split('T')[0] : '';
}

function normalizarCodigoManilla(val) {
  return String(val ?? '').trim().toLowerCase();
}

async function construirMapaAsignacionesManillas(manillasLista = []) {
  const mapa = new Map();

  if (!allReservas || allReservas.length === 0) {
    try {
      const resR = await authFetch(`${API_URL}/reservas?limit=300&_=${Date.now()}`, {
        cache: 'no-store'
      });
      if (resR.ok) {
        const dataR = await resR.json();
        allReservas = Array.isArray(dataR) ? dataR : (dataR.data || dataR.reservas || []);
      }
    } catch {
      // Continuar con los datos disponibles
    }
  }

  const reservasConsultables = (allReservas || []).filter(r => {
    const est = String(r.estado || '').toLowerCase();
    return est !== 'cancelada';
  });

  for (const r of reservasConsultables) {
    const fEntrada = r.fecha_entrada ? String(r.fecha_entrada).split('T')[0] : '';
    const fSalida = r.fecha_salida ? String(r.fecha_salida).split('T')[0] : '';
    const apto = r.habitacion_numero || r.habitacion_id || 'N/A';
    const titularNombre = r.cliente_nombre || r.huesped_nombre || 'Titular sin nombre';
    const titularDoc = r.cliente_documento || r.documento || 'N/A';

    if (r.manilla_titular) {
      mapa.set(normalizarCodigoManilla(r.manilla_titular), {
        persona: titularNombre,
        documento: titularDoc,
        rol: '👑 Titular',
        apartamento: apto,
        reservaId: r.id,
        fechaReferencia: fEntrada || fSalida || '',
        rangoFechas: `${fEntrada || 'N/A'} ➔ ${fSalida || 'N/A'}`
      });
    }

    if (Array.isArray(r.huespedes_detalle)) {
      for (const a of r.huespedes_detalle) {
        const codA = a.codigo_manilla || a.manilla;
        if (codA) {
          const nomA = `${a.nombres || `${a.primer_nombre || ''} ${a.segundo_nombre || ''}`} ${a.apellidos || `${a.primer_apellido || ''} ${a.segundo_apellido || ''}`}`.replace(/\s+/g, ' ').trim();
          mapa.set(normalizarCodigoManilla(codA), {
            persona: nomA || 'Acompañante',
            documento: a.documento || 'N/A',
            rol: '👤 Acompañante',
            apartamento: apto,
            reservaId: r.id,
            fechaReferencia: fEntrada || fSalida || '',
            rangoFechas: `${fEntrada || 'N/A'} ➔ ${fSalida || 'N/A'}`
          });
        }
      }
    }
  }

  const codigosAsignadosFaltantes = manillasLista.filter(m => {
    const est = String(m.estado || 'libre').toLowerCase();
    const cod = normalizarCodigoManilla(m.codigo_manilla);
    return (est === 'asignada' || est === 'ocupada') && cod && !mapa.has(cod);
  });

  if (codigosAsignadosFaltantes.length > 0 && reservasConsultables.length > 0) {
    const candidatosReserva = reservasConsultables.slice(0, 25);
    await Promise.all(
      candidatosReserva.map(async (r) => {
        try {
          const resA = await authFetch(`${API_URL}/reservas/${r.id}/acompanantes?_=${Date.now()}`, {
            cache: 'no-store'
          });
          if (!resA.ok) return;
          const acompList = await resA.json();
          if (!Array.isArray(acompList)) return;

          const fEntrada = r.fecha_entrada ? String(r.fecha_entrada).split('T')[0] : '';
          const fSalida = r.fecha_salida ? String(r.fecha_salida).split('T')[0] : '';
          const apto = r.habitacion_numero || r.habitacion_id || 'N/A';

          for (const a of acompList) {
            const codA = a.codigo_manilla || a.manilla;
            if (!codA) continue;
            const nomA = `${a.nombres || `${a.primer_nombre || ''} ${a.segundo_nombre || ''}`} ${a.apellidos || `${a.primer_apellido || ''} ${a.segundo_apellido || ''}`}`.replace(/\s+/g, ' ').trim();
            mapa.set(normalizarCodigoManilla(codA), {
              persona: nomA || 'Acompañante',
              documento: a.documento || 'N/A',
              rol: '👤 Acompañante',
              apartamento: apto,
              reservaId: r.id,
              fechaReferencia: fEntrada || fSalida || '',
              rangoFechas: `${fEntrada || 'N/A'} ➔ ${fSalida || 'N/A'}`
            });
          }
        } catch {
          // Ignorar errores puntuales por reserva
        }
      })
    );
  }

  return mapa;
}

function limpiarFiltrosManillas() {
  setElementValue('filtro-manilla-texto', '');
  setElementValue('filtro-manilla-desde', '');
  setElementValue('filtro-manilla-hasta', '');
  setElementValue('filtro-manilla-fecha-desde', '');
  setElementValue('filtro-manilla-fecha-hasta', '');
  setElementValue('filtro-manilla-estado', 'todas');
  filtrarTablaManillas();
}

function filtrarTablaManillas() {
  const tbody = document.getElementById('lista-manillas');
  if (!tbody) return;

  const texto = (document.getElementById('filtro-manilla-texto')?.value || '').trim().toLowerCase();
  const desdeNum = parseInt(document.getElementById('filtro-manilla-desde')?.value || '', 10);
  const hastaNum = parseInt(document.getElementById('filtro-manilla-hasta')?.value || '', 10);
  const fechaDesde = document.getElementById('filtro-manilla-fecha-desde')?.value || '';
  const fechaHasta = document.getElementById('filtro-manilla-fecha-hasta')?.value || '';
  const estadoSel = (document.getElementById('filtro-manilla-estado')?.value || 'todas').toLowerCase();

  const filtradas = (manillasDetalleCache || []).filter(m => {
    const codStr = String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim();
    const codNum = parseInt(codStr, 10);
    const asig = asignacionesManillasMap.get(normalizarCodigoManilla(codStr)) || null;
    const clasif = obtenerClasificacionManilla(m, asig);

    if (estadoSel === 'libre' && !clasif.disponible) return false;
    if (estadoSel === 'asignada' && clasif.disponible) return false;
    if (estadoSel === 'perdida' && clasif.clave !== 'perdida') return false;
    if (estadoSel === 'usada' && clasif.clave !== 'usada') return false;

    if (!Number.isNaN(desdeNum) && (Number.isNaN(codNum) || codNum < desdeNum)) return false;
    if (!Number.isNaN(hastaNum) && (Number.isNaN(codNum) || codNum > hastaNum)) return false;

    const fechaItem = asig?.fechaReferencia || extraerFechaManillaIso(m);
    if (fechaDesde && (!fechaItem || fechaItem < fechaDesde)) return false;
    if (fechaHasta && (!fechaItem || fechaItem > fechaHasta)) return false;

    if (texto) {
      const matchCod = codStr.toLowerCase().includes(texto);
      const matchEst = clasif.etiqueta.toLowerCase().includes(texto);
      const matchPersona = String(asig?.persona || '').toLowerCase().includes(texto);
      const matchDoc = String(asig?.documento || '').toLowerCase().includes(texto);
      const matchApto = String(asig?.apartamento || '').toLowerCase().includes(texto);
      if (!matchCod && !matchEst && !matchPersona && !matchDoc && !matchApto) return false;
    }

    return true;
  });

  if (filtradas.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: #666; padding: 15px;">No hay manillas que coincidan con los filtros.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtradas.map(m => {
    const codStr = String(m.codigo_manilla ?? m.codigo ?? m.numero ?? '').trim();
    const asig = asignacionesManillasMap.get(normalizarCodigoManilla(codStr));
    const clasif = obtenerClasificacionManilla(m, asig);
    const estiloBadge = clasif.estiloExtra ? `style="${clasif.estiloExtra}"` : '';

    const estadoBadge = `<span class="${clasif.badgeClass}" ${estiloBadge}>${escapeHtml(clasif.etiqueta)}</span>`;

    const asignadoHtml = asig
      ? `<div>
           <strong>${escapeHtml(asig.persona)}</strong> <span style="font-size:11px; color:#475569;">(${escapeHtml(asig.rol)})</span><br>
           <small style="color:#64748b;">Doc: ${escapeHtml(asig.documento)} · Apto ${escapeHtml(asig.apartamento)}</small>
         </div>`
      : (clasif.disponible
          ? '<span style="color:#64748b; font-size:12px;">Sin asignar</span>'
          : `<span style="color:#b45309; font-size:12px;">${escapeHtml(clasif.etiqueta)}</span>`);

    const fechaHtml = asig?.rangoFechas
      ? `<small style="color:#334155;">${escapeHtml(asig.rangoFechas)}</small>`
      : `<small style="color:#64748b;">${escapeHtml(extraerFechaManillaIso(m) || '—')}</small>`;

    return `
      <tr>
        <td><strong>#${escapeHtml(codStr)}</strong></td>
        <td>${estadoBadge}</td>
        <td>${asignadoHtml}</td>
        <td>${fechaHtml}</td>
      </tr>
    `;
  }).join('');
}

async function cargarManillas() {
  const tbody = document.getElementById('lista-manillas');
  if (!tbody) return;

  try {
    const res = await authFetch(`${API_URL}/inventario/manillas?_=${Date.now()}`, {
      cache: 'no-store'
    });

    if (res.ok) {
      const data = await res.json();
      manillasDetalleCache = Array.isArray(data) ? data : [];
      inventarioManillasCache = manillasDetalleCache;

      if (manillasDetalleCache.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: #666; padding: 15px;">No hay manillas registradas.</td></tr>`;
        return;
      }

      asignacionesManillasMap = await construirMapaAsignacionesManillas(manillasDetalleCache);
      filtrarTablaManillas();
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar manillas:', err);
    }
  }
}

function openCheckInModal(roomId, numero) {
  setElementValue('checkin-room-id', roomId);
  setElementText('checkin-room-title', `Informar Próxima Reserva - Apto ${numero}`);
  const modal = document.getElementById('propietario-checkin-modal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function closeCheckInModal() {
  const modal = document.getElementById('propietario-checkin-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.style.display = 'none';
}

function toggleSelectAll(source) {
  const checkboxes = document.querySelectorAll('.room-checkbox');
  checkboxes.forEach(cb => { cb.checked = source.checked; });
}

async function eliminarSeleccionados() {
  const checkboxes = document.querySelectorAll('.room-checkbox:checked');
  if (checkboxes.length === 0) {
    alert('Selecciona al menos una propiedad.');
    return;
  }

  if (!confirm(`¿Eliminar las ${checkboxes.length} propiedades seleccionadas?`)) return;

  const promesas = Array.from(checkboxes).map(async (cb) => {
    try {
      const res = await authFetch(`${API_URL}/habitaciones/${cb.value}`, {
        method: 'DELETE'
      });
      return res.ok;
    } catch {
      return false;
    }
  });

  const resultados = await Promise.all(promesas);
  const exitosos = resultados.filter(Boolean).length;
  alert(`Se eliminaron correctamente ${exitosos} de ${checkboxes.length} propiedades.`);
  loadRooms();
}

function openRoomModal() {
  setElementText('modal-title', 'Registrar Propiedad');
  setElementValue('room-id-edit', '');
  const form = document.getElementById('room-form');
  if (form) form.reset();
  setElementValue('room-capacity', 4);
  const modal = document.getElementById('room-modal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function openEditRoomModal(id, numero, tipo, precio, nombres, apellidos, email, celular, capacidad = 4) {
  setElementText('modal-title', 'Editar Propiedad');
  setElementValue('room-id-edit', id);
  setElementValue('room-number', numero);
  setElementValue('room-type', tipo || 'Apartamento');
  setElementValue('room-price', precio);
  setElementValue('room-capacity', capacidad || 4);
  setElementValue('owner-name', nombres);
  setElementValue('owner-lastname', apellidos);
  setElementValue('owner-email', email);
  setElementValue('owner-phone', celular);

  const modal = document.getElementById('room-modal');
  if (!modal) {
    console.warn('No se encontró #room-modal en el DOM.');
    return;
  }
  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}

function closeRoomModal() {
  const modal = document.getElementById('room-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.style.display = 'none';
}

async function saveRoom(event) {
  event.preventDefault();
  await ejecutarConBloqueoBoton(event, 'Guardando...', async () => {
    const getVal = (id) => document.getElementById(id)?.value ?? '';

    const idEdit = getVal('room-id-edit').trim();
    const isEditing = idEdit !== '';
    const edificio_id = localStorage.getItem('edificio_id') || null;
    const capacidad = Math.max(1, Number(getVal('room-capacity')) || 4);

    const payload = {
      numero: getVal('room-number').trim(),
      tipo: getVal('room-type').trim() || 'Apartamento',
      precio_noche: Number(getVal('room-price')) || 0,
      capacidad,
      email_propietario: getVal('owner-email').trim(),
      nombres_propietario: getVal('owner-name').trim(),
      apellidos_propietario: getVal('owner-lastname').trim(),
      celular_propietario: getVal('owner-phone').trim(),
      estado: 'Disponible',
      ...(edificio_id ? { edificio_id } : {})
    };

    const url = isEditing ? `${API_URL}/habitaciones/${idEdit}` : `${API_URL}/habitaciones`;
    const method = isEditing ? 'PUT' : 'POST';

    try {
      const res = await authFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        closeRoomModal();
        loadRooms();
      } else {
        const data = await res.json().catch(() => ({}));
        alert('Error al guardar: ' + (data.mensaje || data.error || 'Error desconocido'));
      }
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        console.error(err);
        alert('Error de conexión con el servidor');
      }
    }
  });
}

async function realizarCheckOut(id) {
  if (!confirm('¿Desea realizar el Check-Out de esta habitación y liberarla?')) return;

  try {
    const roomObj = (allRooms || []).find(r => String(r.id ?? r._id) === String(id));
    const roomNum = String(roomObj?.numero || roomObj?.room_number || '').trim().toLowerCase();

    let reservasCandidatas = Array.isArray(allReservas) ? allReservas : [];
    if (!reservasCandidatas.length) {
      try {
        const resList = await authFetch(`${API_URL}/reservas?limit=200&_=${Date.now()}`, { cache: 'no-store' });
        if (resList.ok) {
          const dataList = await resList.json();
          reservasCandidatas = Array.isArray(dataList) ? dataList : (dataList.data || dataList.reservas || []);
          allReservas = reservasCandidatas;
        }
      } catch {
        // Continuar aunque no se pueda consultar el listado previo
      }
    }

    const reservaActiva = reservasCandidatas.find(r => {
      const est = String(r.estado || '').toLowerCase();
      if (est === 'cancelada' || est === 'finalizada') return false;
      const matchId = r.habitacion_id && String(r.habitacion_id) === String(id);
      const matchNum = roomNum && r.habitacion_numero && String(r.habitacion_numero).trim().toLowerCase() === roomNum;
      return matchId || matchNum;
    });

    if (reservaActiva && reservaActiva.id) {
      try {
        await authFetch(`${API_URL}/reservas/${reservaActiva.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            estado: 'finalizada',
            fecha_salida: obtenerFechaLocalISO()
          })
        });
      } catch {
        // No bloquear el check-out de habitación si el endpoint de reserva difiere
      }
    }

    const res = await authFetch(`${API_URL}/habitaciones/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        estado: 'Disponible',
        proximo_huesped: null,
        fecha_ingreso: null,
        fecha_salida: null
      })
    });

    if (res.ok) {
      loadedSections.delete('reservas');
      loadedSections.delete('inventario');
      loadedSections.delete('consultas');
      await loadRooms();
      await loadHistorialReservas();
      if (typeof prepararManillasParaCheckIn === 'function') {
        await prepararManillasParaCheckIn();
      }
      alert('Check-Out realizado con éxito. Habitación liberada.');
    } else {
      alert('No se pudo realizar el Check-Out');
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      alert('Error de conexión');
    }
  }
}

async function eliminarHabitacion(id, numero) {
  if (!confirm(`¿Eliminar la propiedad "${numero}"?`)) return;
  try {
    const res = await authFetch(`${API_URL}/habitaciones/${id}`, {
      method: 'DELETE'
    });
    if (res.ok) loadRooms();
    else alert('No se pudo eliminar');
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      alert('Error de conexión');
    }
  }
}

// --- HISTORIAL DE RESERVAS, BUSCADOR, EXPORTACIÓN & COMPROBANTES ---

function asegurarBarraHerramientasReservas() {
  const tbody = document.getElementById('historial-list');
  if (!tbody) return;
  const tabla = tbody.closest('table');
  if (!tabla || document.getElementById('reservas-toolbar')) return;

  const toolbar = document.createElement('div');
  toolbar.id = 'reservas-toolbar';
  toolbar.style.cssText = `display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; background:${PALETA_PANEL.superficie}; padding:10px 12px; border-radius:6px; border:1px solid ${PALETA_PANEL.borde};`;
  toolbar.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; flex:1;">
      <input
        type="text"
        id="search-reservas-input"
        placeholder="🔍 Buscar por # Registro, Apto, Titular, Documento o Boleta..."
        style="flex:1; min-width:250px; padding:8px 12px; border:1px solid ${PALETA_PANEL.borde}; border-radius:5px; font-size:13px;"
      />
      <select id="filter-reservas-estado" style="padding:8px 10px; border:1px solid ${PALETA_PANEL.borde}; border-radius:5px; font-size:13px; color:${PALETA_PANEL.primario};">
        <option value="todos">Todos los estados</option>
        <option value="ocupada">Ocupada</option>
        <option value="confirmada">Confirmada</option>
        <option value="pendiente">Pendiente</option>
        <option value="finalizada">Finalizada</option>
        <option value="cancelada">Cancelada</option>
      </select>
      <select id="filter-reservas-hoy" style="padding:8px 10px; border:1px solid ${PALETA_PANEL.borde}; border-radius:5px; font-size:13px; color:${PALETA_PANEL.primario};">
        <option value="todos">Cualquier fecha</option>
        <option value="llegada_hoy">🛬 Por llegar hoy</option>
        <option value="salida_hoy">🛫 Check-out hoy</option>
      </select>
    </div>
    <div style="display:flex; gap:8px; align-items:center;">
      <button type="button" onclick="exportarReservasCSV()" style="background:${PALETA_PANEL.exito}; color:white; border:none; padding:8px 12px; border-radius:5px; cursor:pointer; font-weight:bold; font-size:12px;">
        📊 Exportar Excel / CSV
      </button>
    </div>
  `;

  tabla.parentNode.insertBefore(toolbar, tabla);

  const input = document.getElementById('search-reservas-input');
  const select = document.getElementById('filter-reservas-estado');
  const selectHoy = document.getElementById('filter-reservas-hoy');
  if (input) input.addEventListener('input', filtrarHistorialReservas);
  if (select) select.addEventListener('change', filtrarHistorialReservas);
  if (selectHoy) selectHoy.addEventListener('change', filtrarHistorialReservas);
}

function obtenerReservasFiltradas() {
  const role = (localStorage.getItem('user_role') || 'propietario').toLowerCase().trim();
  const userId = localStorage.getItem('user_id');
  const userEmail = (localStorage.getItem('user_email') || '').toLowerCase();
  const filtroRapidoHoy = document.getElementById('filter-reservas-hoy')?.value || 'todos';
  const hoy = obtenerFechaLocalISO();

  const texto = (document.getElementById('search-reservas-input')?.value || '').trim().toLowerCase();
  const estadoFiltro = (document.getElementById('filter-reservas-estado')?.value || 'todos').toLowerCase();

  let base = (allReservas || []).filter(item => {
    const estadoItem = (item.estado || 'pendiente').toLowerCase();
    if (estadoFiltro !== 'todos' && estadoItem !== estadoFiltro) {
      return false;
    }

    if (!texto) return true;

    const ordenEdificio = String(item.numero_orden_edificio ?? item.id ?? '').toLowerCase();
    const idSistema = String(item.id ?? '').toLowerCase();
    const apto = String(item.habitacion_numero || item.habitacion_id || '').toLowerCase();
    const titular = String(item.cliente_nombre || item.huesped_nombre || '').toLowerCase();
    const documento = String(item.cliente_documento || item.documento || '').toLowerCase();
    const boleta = String(item.boleta || '').toLowerCase();

    return (
      ordenEdificio.includes(texto) ||
      idSistema.includes(texto) ||
      apto.includes(texto) ||
      titular.includes(texto) ||
      documento.includes(texto) ||
      boleta.includes(texto)
    );
  });

  if (role === 'propietario') {
    const misRoomIds = new Set(
      (allRooms || []).map(r => String(r.id ?? r._id))
    );
    const misRoomNums = new Set(
      (allRooms || []).map(r => String(r.numero || r.room_number || '').trim().toLowerCase()).filter(Boolean)
    );

    base = base.filter(item => {
      const porId = item.habitacion_id && misRoomIds.has(String(item.habitacion_id));
      const porNum = item.habitacion_numero && misRoomNums.has(String(item.habitacion_numero).trim().toLowerCase());
      const porEmail = userEmail && String(item.email_propietario || '').toLowerCase() === userEmail;
      const porUser = userId && String(item.propietario_id || item.user_id || '') === String(userId);
      return porId || porNum || porEmail || porUser;
    });
  }

  if (filtroRapidoHoy === 'llegada_hoy') {
    return base.filter(r => String(r.fecha_entrada || '').split('T')[0] === hoy);
  }
  if (filtroRapidoHoy === 'salida_hoy') {
    return base.filter(r => String(r.fecha_salida || '').split('T')[0] === hoy);
  }

  return base;
}

const filtrarHistorialReservas = debounce(() => {
  renderTablaHistorial(obtenerReservasFiltradas());
}, 180);

function exportarReservasCSV() {
  const lista = obtenerReservasFiltradas();
  if (lista.length === 0) {
    alert('No hay reservas para exportar con los filtros actuales.');
    return;
  }

  const edificio = (localStorage.getItem('edificio_nombre') || 'Edificio').replace(/\s+/g, '_');
  const fecha = new Date().toISOString().split('T')[0];

  const encabezados = [
    'Registro Edificio #',
    'ID Sistema',
    'Apartamento',
    'Titular',
    'Documento',
    'Manilla Titular',
    'Boleta',
    'Entrada',
    'Salida',
    'Estado',
    'Vehículo',
    'Placa'
  ];

  const filas = lista.map(r => [
    r.numero_orden_edificio ?? r.id ?? '',
    r.id ?? '',
    r.habitacion_numero || r.habitacion_id || '',
    r.cliente_nombre || r.huesped_nombre || '',
    r.cliente_documento || r.documento || '',
    r.manilla_titular || '',
    r.boleta || '',
    r.fecha_entrada ? String(r.fecha_entrada).split('T')[0] : '',
    r.fecha_salida ? String(r.fecha_salida).split('T')[0] : '',
    r.estado || '',
    r.vehiculo || 'NO',
    r.placa || ''
  ]);

  exportarACSV(`Reservas_${edificio}_${fecha}.csv`, encabezados, filas);
}

async function loadHistorialReservas() {
  const tbody = document.getElementById('historial-list');
  if (!tbody) return;

  asegurarBarraHerramientasReservas();
  tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 20px; color: #666;">Cargando reservas...</td></tr>`;

  try {
    const res = await authFetch(`${API_URL}/reservas?limit=200&_=${Date.now()}`, {
      cache: 'no-store'
    });

    if (res.ok) {
      const data = await res.json();
      const reservas = Array.isArray(data) ? data : (data.data || data.reservas || []);
      allReservas = reservas;
      loadedSections.add('reservas');
      actualizarBadgeCheckOuts();
      renderTablaHistorial(obtenerReservasFiltradas());
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar reservas:', err);
    }
  }
}

function renderTablaHistorial(lista) {
  const tbody = document.getElementById('historial-list');
  if (!tbody) return;

  if (lista.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 20px; color: #666;">No se encontraron reservas con los criterios seleccionados.</td></tr>`;
    return;
  }

  tbody.innerHTML = lista.map(item => {
    const estado = (item.estado || 'pendiente').toLowerCase();
    let estadoBadge = `<span style="background:${PALETA_PANEL.acento}; color:white; padding:4px 8px; border-radius:12px; font-weight:bold; font-size:12px;">Pendiente</span>`;

    if (estado === 'ocupada' || estado === 'confirmada') {
      estadoBadge = `<span style="background:${PALETA_PANEL.exito}; color:white; padding:4px 8px; border-radius:12px; font-weight:bold; font-size:12px;">Ocupada</span>`;
    } else if (estado === 'finalizada') {
      estadoBadge = '<span style="background:#6c757d; color:white; padding:4px 8px; border-radius:12px; font-weight:bold; font-size:12px;">Finalizada</span>';
    } else if (estado === 'cancelada') {
      estadoBadge = '<span style="background:#dc3545; color:white; padding:4px 8px; border-radius:12px; font-weight:bold; font-size:12px;">Cancelada</span>';
    }

    const cliente = item.cliente_nombre || item.huesped_nombre || 'Sin cliente asignado';
    const docCliente = item.cliente_documento || item.documento || '';
    const numeroHabitacion = item.habitacion_numero || item.habitacion_id || 'N/A';
    const ordenEdificio = item.numero_orden_edificio ?? item.id;
    const boletaInfo = item.boleta ? ` · Boleta #${escapeHtml(item.boleta)}` : '';
    const fechaEntrada = item.fecha_entrada ? String(item.fecha_entrada).split('T')[0] : 'N/A';
    const fechaSalida = item.fecha_salida ? String(item.fecha_salida).split('T')[0] : 'N/A';

    return `
      <tr>
        <td>
          <span style="background:${PALETA_PANEL.primario}; color:white; padding:2px 6px; border-radius:4px; font-size:10px; font-weight:bold;">Reg #${escapeHtml(ordenEdificio)}</span><br>
          <strong>Apto ${escapeHtml(numeroHabitacion)}</strong><br>
          <small style="color:#666;">ID: ${escapeHtml(item.id)}${boletaInfo}</small>
        </td>
        <td>
          <strong>${escapeHtml(cliente)}</strong>
          ${docCliente ? `<br><small style="color:#666;">Doc: ${escapeHtml(docCliente)}</small>` : ''}
        </td>
        <td>
          <button onclick="abrirModalGestionAcompanantes('${escapeJs(item.id)}', '${escapeJs(numeroHabitacion)}')" style="background:${PALETA_PANEL.primario}; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer; font-weight:bold; font-size:11px;">
            👥 Acompañantes / Manillas
          </button>
        </td>
        <td>📅 ${escapeHtml(fechaEntrada)} ➔ ${escapeHtml(fechaSalida)}</td>
        <td>${estadoBadge}</td>
        <td>
          <button onclick="descargarComprobantePDF('${escapeJs(item.id)}')" style="background:${PALETA_PANEL.acento}; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer; font-weight:bold; font-size:12px;">
            📄 Ver Comprobante
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

async function descargarComprobantePDF(reservaId) {
  try {
    const response = await authFetch(`${API_URL}/pdf/comprobante/${reservaId}`, {
      method: 'GET'
    });

    if (response.ok) {
      if (currentPdfObjectUrl) {
        liberarObjectUrlSeguro(currentPdfObjectUrl);
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      currentPdfObjectUrl = url;

      const iframe = document.getElementById('pdf-viewer-frame');
      if (iframe) iframe.src = url;

      const downloadBtn = document.getElementById('pdf-download-btn');
      if (downloadBtn) {
        downloadBtn.href = url;
        downloadBtn.download = `Comprobante_Reserva_${reservaId}.pdf`;
      }

      const modal = document.getElementById('pdf-modal');
      if (modal) {
        modal.classList.remove('hidden');
        modal.style.display = 'flex';
      }
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar PDF:', err);
    }
  }
}

function closePdfModal() {
  const modal = document.getElementById('pdf-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
  const iframe = document.getElementById('pdf-viewer-frame');
  if (iframe) iframe.src = '';
  if (currentPdfObjectUrl) {
    liberarObjectUrlSeguro(currentPdfObjectUrl);
    currentPdfObjectUrl = null;
  }
}

function updateKPIs(rooms) {
  const total = rooms.length;
  const disponibles = rooms.filter(r => (r.estado || r.status || '').toLowerCase() === 'disponible').length;
  const ocupadas = rooms.filter(r => (r.estado || r.status || '').toLowerCase() === 'ocupada').length;

  const elTotal = document.getElementById('kpi-total');
  const elDisp = document.getElementById('kpi-disponibles');
  const elOcup = document.getElementById('kpi-ocupadas');

  if (elTotal) elTotal.innerText = total;
  if (elDisp) elDisp.innerText = disponibles;
  if (elOcup) elOcup.innerText = ocupadas;
}

const filtrarHabitaciones = debounce(() => {
  const estadoFiltro = document.getElementById('filter-status')?.value || 'todos';
  const texto = (document.getElementById('search-input')?.value || '').toLowerCase();

  if (estadoFiltro === 'llegada_hoy' || estadoFiltro === 'salida_hoy') {
    const hoy = obtenerFechaLocalISO();
    const filteredHoy = allRooms.filter(room => {
      const numero = (room.numero || room.room_number || '').toLowerCase();
      const nombres = (room.nombres_propietario || '').toLowerCase();
      const apellidos = (room.apellidos_propietario || '').toLowerCase();
      const coincideTexto = !texto || numero.includes(texto) || nombres.includes(texto) || apellidos.includes(texto);
      if (!coincideTexto) return false;

      const fIng = String(room.fecha_ingreso || room.fecha_inicio || '').split('T')[0];
      const fSal = String(room.fecha_salida || room.fecha_fin || '').split('T')[0];

      if (estadoFiltro === 'llegada_hoy') return fIng === hoy;
      if (estadoFiltro === 'salida_hoy') return fSal === hoy;
      return true;
    });
    renderRoomsTable(filteredHoy);
    return;
  }

  const filtered = allRooms.filter(room => {
    const numero = (room.numero || room.room_number || '').toLowerCase();
    const nombres = (room.nombres_propietario || '').toLowerCase();
    const apellidos = (room.apellidos_propietario || '').toLowerCase();
    const estado = (room.estado || room.status || '').toLowerCase();

    const coincideTexto = numero.includes(texto) || nombres.includes(texto) || apellidos.includes(texto);
    const coincideEstado = estadoFiltro === 'todos' || estado.includes(estadoFiltro);

    return coincideTexto && coincideEstado;
  });

  renderRoomsTable(filtered);
}, 200);

function logout() {
  resetToLoginScreen();
}

// --- LÓGICA DE GESTIÓN DE VISITAS Y PERSONAL ---

function asegurarBotonExportarVisitas() {
  const searchInput = document.getElementById('search-visitas-input');
  if (!searchInput || document.getElementById('btn-exportar-visitas')) return;

  const btn = document.createElement('button');
  btn.id = 'btn-exportar-visitas';
  btn.type = 'button';
  btn.innerText = '📊 Exportar Visitas CSV';
  btn.style.cssText = `background:${PALETA_PANEL.exito}; color:white; border:none; padding:8px 12px; border-radius:5px; cursor:pointer; font-weight:bold; font-size:12px; margin-left:8px;`;
  btn.onclick = exportarVisitasCSV;
  searchInput.parentNode.insertBefore(btn, searchInput.nextSibling);
}

function obtenerVisitasFiltradas() {
  let datos = allVisitas || [];

  if (pestanaVisitasActiva === 'empleado') {
    datos = datos.filter(item => item.tipo === 'empleado');
  } else if (pestanaVisitasActiva === 'visitante') {
    datos = datos.filter(item => item.tipo === 'visitante');
  }

  const textoBusqueda = (document.getElementById('search-visitas-input')?.value || '').toLowerCase();
  if (textoBusqueda) {
    datos = datos.filter(item => {
      const nom = (item.nombre || '').toLowerCase();
      const doc = (item.documento || '').toLowerCase();
      const apt = (item.apartamento || '').toLowerCase();
      return nom.includes(textoBusqueda) || doc.includes(textoBusqueda) || apt.includes(textoBusqueda);
    });
  }

  return datos;
}

function exportarVisitasCSV() {
  const datos = obtenerVisitasFiltradas();
  if (datos.length === 0) {
    alert('No hay registros de visitas o personal para exportar.');
    return;
  }

  const edificio = (localStorage.getItem('edificio_nombre') || 'Edificio').replace(/\s+/g, '_');
  const fecha = new Date().toISOString().split('T')[0];

  const encabezados = [
    'Tipo',
    'Apartamento',
    'Nombre Completo',
    'Tipo Doc',
    'Documento',
    'Rol / Detalle',
    'Autorización',
    'Estado',
    'Fecha',
    'Hora Entrada',
    'Hora Salida'
  ];

  const filas = datos.map(item => [
    item.tipo || '',
    item.apartamento || '',
    item.nombre || '',
    item.tipo_doc || '',
    item.documento || '',
    `${item.rol || ''} ${item.detalles ? '- ' + item.detalles : ''}`.trim(),
    item.autorizacion || '',
    item.estado || '',
    item.creado_en ? String(item.creado_en).split('T')[0] : '',
    item.hora_entrada ? new Date(item.hora_entrada).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : '',
    item.hora_salida ? new Date(item.hora_salida).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : ''
  ]);

  exportarACSV(`Visitas_Personal_${edificio}_${fecha}.csv`, encabezados, filas);
}

function cambiarPestanaVisitas(tipo) {
  pestanaVisitasActiva = tipo;

  const btnTodos = document.getElementById('tab-btn-todos');
  const btnEmpleados = document.getElementById('tab-btn-empleados');
  const btnVisitantes = document.getElementById('tab-btn-visitantes');

  if (btnTodos && btnEmpleados && btnVisitantes) {
    btnTodos.style.background = tipo === 'todos' ? PALETA_PANEL.acento : '#e0e0e0';
    btnTodos.style.color = tipo === 'todos' ? 'white' : '#333';

    btnEmpleados.style.background = tipo === 'empleado' ? PALETA_PANEL.acento : '#e0e0e0';
    btnEmpleados.style.color = tipo === 'empleado' ? 'white' : '#333';

    btnVisitantes.style.background = tipo === 'visitante' ? PALETA_PANEL.acento : '#e0e0e0';
    btnVisitantes.style.color = tipo === 'visitante' ? 'white' : '#333';
  }

  renderTablaVisitas();
}

function escaparHtmlVisitas(valor) {
  return escapeHtml(valor);
}

async function actualizarSelectsApartamentosVisitas() {
  const selects = [document.getElementById('emp-apto'), document.getElementById('vis-apto')];

  if (!allRooms || allRooms.length === 0) {
    await loadRooms();
  }

  const nombres = [...new Set((allRooms || []).map(room => {
    const num = String(room.numero || room.room_number || 'S/N').trim();
    return /^apto/i.test(num) ? num : `Apto ${num}`;
  }))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));

  selects.forEach(select => {
    if (!select) return;
    select.innerHTML = '<option value="">Seleccione apartamento...</option>' +
      nombres.map(nombre => `<option value="${escapeHtml(nombre)}">${escapeHtml(nombre)}</option>`).join('');
  });
}

async function abrirModalRegistroPersonal() {
  await actualizarSelectsApartamentosVisitas();
  setElementValue('emp-doc', '');
  setElementValue('emp-apellido1', '');
  setElementValue('emp-apellido2', '');
  setElementValue('emp-nombre1', '');
  setElementValue('emp-nombre2', '');
  setElementValue('emp-detalles', '');
  setElementValue('emp-foto-input', '');

  const btnFotoEmp = document.getElementById('btn-foto-emp');
  if (btnFotoEmp) {
    btnFotoEmp.innerText = '📷';
    btnFotoEmp.style.background = PALETA_PANEL.acento;
  }

  const modal = document.getElementById('modal-reg-empleado');
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function cerrarModalEmpleado() {
  const modal = document.getElementById('modal-reg-empleado');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.style.display = 'none';
}

async function abrirModalRegistroVisitante() {
  await actualizarSelectsApartamentosVisitas();
  setElementValue('vis-doc', '');
  setElementValue('vis-apellido1', '');
  setElementValue('vis-apellido2', '');
  setElementValue('vis-nombre1', '');
  setElementValue('vis-nombre2', '');
  setElementValue('vis-autorizacion', 'Autorizado');
  setElementValue('vis-foto-input', '');

  const btnFotoVis = document.getElementById('btn-foto-vis');
  if (btnFotoVis) {
    btnFotoVis.innerText = '📷';
    btnFotoVis.style.background = PALETA_PANEL.acento;
  }

  const modal = document.getElementById('modal-reg-visitante');
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function cerrarModalVisitante() {
  const modal = document.getElementById('modal-reg-visitante');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.style.display = 'none';
}

function procesarEscaneoCedulaPersonal(rawText, prefijo) {
  if (!rawText || rawText.length < 20) return;

  const limpiarTexto = (txt) => (txt || '').replace(/[^\w\sÁÉÍÓÚáéíóúÑñ]/gi, '').trim();
  const partes = rawText.split(/[\s\n\r]+/).filter(p => p.length > 0);

  if (partes.length >= 4) {
    const apellido1 = limpiarTexto(partes[0]);
    const apellido2 = limpiarTexto(partes[1]);
    const nombre1 = limpiarTexto(partes[2]);
    const nombre2 = limpiarTexto(partes[3]);
    const docNum = partes.find(p => /^\d{6,12}$/.test(p)) || partes[partes.length - 1];

    const inputDoc = document.getElementById(`${prefijo}-doc`);
    const inputA1 = document.getElementById(`${prefijo}-apellido1`);
    const inputA2 = document.getElementById(`${prefijo}-apellido2`);
    const inputN1 = document.getElementById(`${prefijo}-nombre1`);
    const inputN2 = document.getElementById(`${prefijo}-nombre2`);

    if (inputDoc && docNum) inputDoc.value = docNum.replace(/[^\d]/g, '');
    if (inputA1) inputA1.value = apellido1;
    if (inputA2) inputA2.value = apellido2;
    if (inputN1) inputN1.value = nombre1;
    if (inputN2) inputN2.value = nombre2;
  }
}

['emp-doc', 'vis-doc'].forEach(id => {
  const input = document.getElementById(id);
  if (input) {
    input.setAttribute('autocomplete', 'off');
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') e.preventDefault();
    });
  }
});

async function guardarRegistroEmpleado(event) {
  event.preventDefault();

  await ejecutarConBloqueoBoton(event, '⏳ Guardando...', async () => {
    const apellido1 = document.getElementById('emp-apellido1').value.trim();
    const apellido2 = document.getElementById('emp-apellido2').value.trim();
    const nombre1 = document.getElementById('emp-nombre1').value.trim();
    const nombre2 = document.getElementById('emp-nombre2').value.trim();

    const nombreCompleto = `${nombre1} ${nombre2 ? nombre2 + ' ' : ''}${apellido1} ${apellido2 ? apellido2 : ''}`.trim();

    const nuevoRegistro = {
      tipo: 'empleado',
      apartamento: document.getElementById('emp-apto').value,
      tipo_doc: document.getElementById('emp-tipo-doc').value,
      documento: document.getElementById('emp-doc').value.trim(),
      nombre: nombreCompleto,
      primer_nombre: nombre1,
      segundo_nombre: nombre2 || null,
      primer_apellido: apellido1,
      segundo_apellido: apellido2 || null,
      detalles: document.getElementById('emp-detalles').value.trim(),
      rol: document.getElementById('emp-rol').value,
      autorizacion: 'Autorizado',
      foto: document.getElementById('emp-foto-input').value
    };

    try {
      const res = await authFetch(`${API_URL}/visitas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nuevoRegistro)
      });

      if (res.ok) {
        cerrarModalEmpleado();
        await cargarVisitasDesdeServidor();
        alert('¡Entrada de personal registrada con éxito en la base de datos!');
      } else {
        const data = await res.json();
        alert('Error: ' + (data.error || data.mensaje || 'No se pudo registrar el ingreso'));
      }
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        alert('Error de conexión con el servidor.');
      }
    }
  });
}

async function guardarRegistroVisitante(event) {
  event.preventDefault();

  await ejecutarConBloqueoBoton(event, '⏳ Guardando...', async () => {
    const autorizacion = document.getElementById('vis-autorizacion').value;

    const apellido1 = document.getElementById('vis-apellido1').value.trim();
    const apellido2 = document.getElementById('vis-apellido2').value.trim();
    const nombre1 = document.getElementById('vis-nombre1').value.trim();
    const nombre2 = document.getElementById('vis-nombre2').value.trim();

    const nombreCompleto = `${nombre1} ${nombre2 ? nombre2 + ' ' : ''}${apellido1} ${apellido2 ? apellido2 : ''}`.trim();

    const nuevoRegistro = {
      tipo: 'visitante',
      apartamento: document.getElementById('vis-apto').value,
      tipo_doc: document.getElementById('vis-tipo-doc').value,
      documento: document.getElementById('vis-doc').value.trim(),
      nombre: nombreCompleto,
      primer_nombre: nombre1,
      segundo_nombre: nombre2 || null,
      primer_apellido: apellido1,
      segundo_apellido: apellido2 || null,
      detalles: 'Visita temporal a apartamento',
      rol: 'Visitante',
      autorizacion: autorizacion,
      foto: document.getElementById('vis-foto-input').value
    };

    try {
      const res = await authFetch(`${API_URL}/visitas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nuevoRegistro)
      });

      if (res.ok) {
        cerrarModalVisitante();
        await cargarVisitasDesdeServidor();
        if (autorizacion === 'Autorizado') {
          alert('¡Visitante registrado con éxito!');
        } else if (autorizacion === 'Pendiente') {
          alert('Visitante registrado en estado Pendiente.');
        } else {
          alert('Se registró el acceso como Rechazado.');
        }
      } else {
        const data = await res.json();
        alert('Error: ' + (data.error || data.mensaje || 'No se pudo registrar el visitante'));
      }
    } catch (err) {
      if (err.message !== 'Sesión expirada') {
        alert('Error de conexión con el servidor.');
      }
    }
  });
}

async function cargarVisitasDesdeServidor() {
  const tbody = document.getElementById('tabla-visitas-personal');
  if (!tbody) return;

  asegurarBotonExportarVisitas();
  tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 20px; color: #666;">Cargando registros de visitas...</td></tr>`;

  try {
    const res = await authFetch(`${API_URL}/visitas`);

    if (res.ok) {
      const datos = await res.json();
      allVisitas = Array.isArray(datos) ? datos : [];
      loadedSections.add('visitas');
      renderTablaVisitas();
    } else {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 20px; color: red;">No se pudieron cargar los registros.</td></tr>`;
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar visitas:', err);
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 20px; color: red;">Error al conectar con el servidor.</td></tr>`;
    }
  }
}

function renderTablaVisitas() {
  const tbody = document.getElementById('tabla-visitas-personal');
  if (!tbody) return;

  if (!allVisitas || allVisitas.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 20px; color: #666;">No hay registros activos de visitas o personal.</td></tr>`;
    return;
  }

  const datos = obtenerVisitasFiltradas();

  if (datos.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 20px; color: #666;">No se encontraron registros con los filtros actuales.</td></tr>`;
    return;
  }

  const e = escaparHtmlVisitas;

  tbody.innerHTML = datos.map(item => {
    const tipoBadge = item.tipo === 'empleado'
      ? `<span style="background:${PALETA_PANEL.exito}; color:white; padding:3px 8px; border-radius:12px; font-size:11px; font-weight:bold;">👷 Empleado / Mantenimiento</span>`
      : `<span style="background:${PALETA_PANEL.acento}; color:white; padding:3px 8px; border-radius:12px; font-size:11px; font-weight:bold;">🚪 Visitante</span>`;

    let detalleBadge = '';
    if (item.tipo === 'empleado') {
      detalleBadge = `<strong style="color: #333;">${e(item.rol)}</strong><br><small style="color:#666;">${e(item.detalles)}</small>`;
    } else {
      const authEstado = item.autorizacion || 'Autorizado';
      let colorAuth = PALETA_PANEL.exito;
      if (authEstado === 'Pendiente') colorAuth = '#ffc107';
      if (authEstado === 'Rechazado') colorAuth = '#dc3545';
      detalleBadge = `<span style="background:${colorAuth}; color:white; padding:3px 8px; border-radius:10px; font-size:11px; font-weight:bold;">${e(authEstado)}</span>`;
    }

    let colorEstado = PALETA_PANEL.exito;
    let textoEstado = item.estado || 'En Torre';
    if (textoEstado === 'Esperando autorización' || item.autorizacion === 'Pendiente') colorEstado = '#e0a800';
    if (textoEstado === 'Acceso denegado' || item.autorizacion === 'Rechazado') colorEstado = '#dc3545';
    if (textoEstado === 'Retirado') colorEstado = '#666';

    let accionBtn = '<span style="color: #666; font-size: 11px;">—</span>';
    if (textoEstado === 'En Torre') {
      accionBtn = `<button onclick="marcarSalidaVisita('${escapeJs(item.id)}')" style="background:#dc3545; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer; font-weight:bold; font-size:11px;">🚪 Registrar Salida</button>`;
    } else if (item.autorizacion === 'Pendiente') {
      accionBtn = `
        <button onclick="resolverAutorizacionVisita('${escapeJs(item.id)}', 'Autorizado')" style="background:${PALETA_PANEL.exito}; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer; font-weight:bold; font-size:11px; margin-right:4px;">✅ Autorizar</button>
        <button onclick="resolverAutorizacionVisita('${escapeJs(item.id)}', 'Rechazado')" style="background:#6c757d; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer; font-weight:bold; font-size:11px;">⛔ Denegar</button>`;
    } else if (textoEstado === 'Retirado') {
      accionBtn = '<span style="color: #666; font-size: 11px;">Salida registrada</span>';
    }

    const horaEntradaFmt = item.hora_entrada ? new Date(item.hora_entrada).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
    const fechaFmt = item.creado_en ? String(item.creado_en).split('T')[0] : '';

    const fotoMini = item.foto
      ? `<img src="${e(item.foto)}" onclick="verFotoCompleta('${escapeJs(item.foto)}')" style="width:35px; height:35px; border-radius:50%; object-fit:cover; border:2px solid ${PALETA_PANEL.exito}; cursor:pointer; vertical-align:middle; margin-right:8px;" title="Clic para ampliar foto">`
      : '';

    return `
      <tr>
        <td>${tipoBadge}</td>
        <td><strong>${e(item.apartamento)}</strong></td>
        <td>
          <div style="display:flex; align-items:center;">
            ${fotoMini}
            <div>
              <strong>${e(item.nombre)}</strong><br>
              <small style="color:#666;">${e(item.tipo_doc)} ${e(item.documento)}</small>
            </div>
          </div>
        </td>
        <td>${detalleBadge}</td>
        <td><span style="color:${colorEstado}; font-weight:bold; font-size:12px;">${e(textoEstado)}</span></td>
        <td>
          <strong>${e(horaEntradaFmt)}</strong><br>
          <small style="color:#666;">${e(fechaFmt)}</small>
        </td>
        <td>${accionBtn}</td>
      </tr>
    `;
  }).join('');
}

async function marcarSalidaVisita(id) {
  if (!confirm('¿Confirmar la salida (Check-Out) de esta persona del edificio?')) return;

  try {
    const res = await authFetch(`${API_URL}/visitas/${id}/salida`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hora_salida: new Date().toISOString() })
    });

    if (res.ok) {
      await cargarVisitasDesdeServidor();
      alert('Salida registrada con éxito.');
    } else {
      alert('No se pudo registrar la salida.');
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      alert('Error de conexión.');
    }
  }
}

async function resolverAutorizacionVisita(id, decision) {
  const etiquetaAccion = decision === 'Autorizado' ? 'autorizar el ingreso' : 'denegar el ingreso';
  if (!confirm(`¿Deseas ${etiquetaAccion} de este visitante?`)) return;

  try {
    const res = await authFetch(`${API_URL}/visitas/${id}/autorizacion`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autorizacion: decision })
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      await cargarVisitasDesdeServidor();
      alert(data.mensaje || `Estado actualizado a ${decision}.`);
    } else {
      alert('Error al actualizar autorización: ' + (data.error || data.mensaje || 'No se pudo completar'));
    }
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      alert('Error de conexión.');
    }
  }
}

const filtrarVisitasPersonal = debounce(() => {
  renderTablaVisitas();
}, 200);

async function cargarReportesDashboard() {
  try {
    const res = await authFetch(`${API_URL}/reportes/dashboard`);
    if (!res.ok) return;

    const data = await res.json();
    const elOcup = document.getElementById('rep-kpi-ocupadas');
    const elPaq = document.getElementById('rep-kpi-paquetes');
    const elVisAct = document.getElementById('rep-kpi-visitas-activas');
    const elVisTot = document.getElementById('rep-kpi-total-visitas');

    if (elOcup) elOcup.innerText = data.reservas_ocupadas ?? 0;
    if (elPaq) elPaq.innerText = data.paquetes_pendientes ?? 0;
    if (elVisAct) elVisAct.innerText = data.visitas_activas ?? 0;
    if (elVisTot) elVisTot.innerText = data.total_visitas_historico ?? 0;
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar reportes:', err);
    }
  }
}

async function cargarAuditoriaLogs() {
  const tbody = document.getElementById('tabla-auditoria');
  if (!tbody) return;

  const role = (localStorage.getItem('user_role') || 'propietario').toLowerCase().trim();
  const isAdmin = role === 'admin' || role === 'administrador';
  if (!isAdmin) return;

  tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 15px; color: #666;">Cargando bitácora de auditoría...</td></tr>`;

  try {
    const res = await authFetch(`${API_URL}/auditoria?limit=100`);
    if (res.status === 403) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 15px; color: #666;">Solo los administradores pueden consultar la bitácora.</td></tr>`;
      return;
    }
    if (!res.ok) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 15px; color: #dc3545;">No se pudo cargar la bitácora.</td></tr>`;
      return;
    }

    const data = await res.json();
    const logs = Array.isArray(data) ? data : (data.logs || data.data || []);

    if (logs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 15px; color: #666;">No hay eventos de auditoría registrados para este edificio.</td></tr>`;
      return;
    }

    tbody.innerHTML = logs.map(log => {
      const fechaRaw = log.creado_en || log.fecha || log.created_at || '';
      const fechaFmt = fechaRaw ? new Date(fechaRaw).toLocaleString('es-CO') : '—';
      const usuarioTxt = log.usuario_nombre || log.usuario_email || log.usuario_id || 'Sistema';
      const moduloTxt = log.modulo || '—';
      const accionTxt = log.accion || '—';
      const detalleTxt = typeof log.detalle === 'string' ? log.detalle : JSON.stringify(log.detalle || {});

      return `
        <tr>
          <td style="white-space: nowrap;">${escapeHtml(fechaFmt)}</td>
          <td><strong>${escapeHtml(usuarioTxt)}</strong></td>
          <td><span style="background:#e2e8f0; color:${PALETA_PANEL.primario}; padding:2px 8px; border-radius:10px; font-size:11px; font-weight:bold;">${escapeHtml(moduloTxt)}</span></td>
          <td><strong>${escapeHtml(accionTxt)}</strong></td>
          <td style="font-size:12px; color:#475569;">${escapeHtml(detalleTxt)}</td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    if (err.message !== 'Sesión expirada') {
      console.error('Error al cargar auditoría:', err);
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 15px; color: #dc3545;">Error de conexión al consultar auditoría.</td></tr>`;
    }
  }
}

function verFotoCompleta(url) {
  if (!url) return;
  const img = document.getElementById('img-foto-zoom');
  const modal = document.getElementById('modal-ver-foto');
  if (img) img.src = url;
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function cerrarModalVerFoto() {
  const modal = document.getElementById('modal-ver-foto');
  const img = document.getElementById('img-foto-zoom');
  if (modal) {
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
  if (img) img.src = '';
}

window.addEventListener('DOMContentLoaded', () => {
  const token = localStorage.getItem('jwt_token');
  if (token) {
    showDashboard();
  } else {
    resetToLoginScreen();
  }
});