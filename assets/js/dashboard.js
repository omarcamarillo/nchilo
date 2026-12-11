import {
  auth,
  db,
  waitForAuthReady,
  signOut,
  onAuthStateChanged,
  collection,
  doc,
  addDoc,
  getDoc,
  getDocs,
  updateDoc,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
  Timestamp
} from "./firebase.js";

let creditosList = [];
let apartadosList = [];
let unsubCreditos = null;
let unsubApartados = null;
let activeTab = "estadisticas";
let previousListTab = "estadisticas";
let credFilter = "todos";
let apFilter = "todos";
let expedienteActual = null; // { tipo: 'credito' | 'apartado', id: string }
let histTipoFilter = "todos";
let histSortOrder = "recientes";


const defaultConfig = {
  nombre: "Novedades Chilo - Saldos y Segunda",
  direccion: "Calle Principal #123",
  telefono: "Tel: 000-000-0000",
  pie: "¡Gracias por su preferencia!"
};

function getBusinessConfig() {
  try {
    return { ...defaultConfig, ...JSON.parse(localStorage.getItem("nc_business_cfg") || "{}") };
  } catch {
    return defaultConfig;
  }
}

function saveBusinessConfig(cfg) {
  localStorage.setItem("nc_business_cfg", JSON.stringify(cfg));
  document.getElementById("businessNameBadge").textContent = cfg.nombre;
}

function setDbStatus(ok, text) {
  const dot = document.getElementById("connDot");
  const label = document.getElementById("connStatusLabel");
  if (dot) dot.classList.toggle("err", !ok);
  if (label) label.textContent = text;
}

const money = (n) => `$${Number(n || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function toDateObj(ts) {
  if (!ts) return new Date();
  return ts.toDate ? ts.toDate() : new Date(ts);
}

function formatDate(ts) {
  return toDateObj(ts).toLocaleString("es-MX", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatOnlyDate(ts) {
  return toDateObj(ts).toLocaleDateString("es-MX", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
}

function formatDayKey(ts) {
  const d = toDateObj(ts);
  return d.toLocaleDateString("es-MX", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
  });
}

function formatTimeOnly(ts) {
  return toDateObj(ts).toLocaleTimeString("es-MX", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function generarFolio(prefijo) {
  const now = new Date();
  const rand = Math.floor(100 + Math.random() * 900);
  return `${prefijo}-${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${rand}`;
}

function openModal(id) {
  const backdrop = document.getElementById(id);
  if (!backdrop) return;
  backdrop.classList.remove("hidden");

  const firstInput = backdrop.querySelector("input:not([type='hidden']):not([readonly]), textarea, select");
  if (firstInput) {
    setTimeout(() => {
      try { firstInput.focus(); } catch {}
    }, 60);
  }

  const card = backdrop.querySelector(".gsap-modal-card");
  if (window.gsap && card) {
    gsap.fromTo(
      card,
      { y: 18, opacity: 0.92, scale: 0.985 },
      {
        y: 0,
        opacity: 1,
        scale: 1,
        duration: 0.22,
        ease: "power2.out",
        clearProps: "transform"
      }
    );
  }
}

function closeModal(id) {
  document.getElementById(id).classList.add("hidden");
}

document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close")));
});

function switchTab(tabName) {
  activeTab = tabName;
  if (tabName === "estadisticas" || tabName === "creditos" || tabName === "apartados" || tabName === "configuracion") {
    previousListTab = tabName;
  }

  document.getElementById("tab-estadisticas").classList.toggle("hidden", tabName !== "estadisticas");
  document.getElementById("tab-creditos").classList.toggle("hidden", tabName !== "creditos");
  document.getElementById("tab-apartados").classList.toggle("hidden", tabName !== "apartados");
  document.getElementById("tab-expediente").classList.toggle("hidden", tabName !== "expediente");
  document.getElementById("tab-configuracion")?.classList.toggle("hidden", tabName !== "configuracion");

  document.querySelectorAll(".nav-btn[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-tab") === tabName);
  });

  if (tabName === "configuracion") {
    cargarSeccionConfiguracion();
  }

  if (tabName === "estadisticas") {
    updateStats();
    if (window.gsap) {
      gsap.fromTo(
        "#tab-estadisticas .gsap-stat",
        { y: 14, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.35, stagger: 0.05, ease: "power2.out", clearProps: "transform" }
      );
    }
  } else if (tabName === "creditos" || tabName === "apartados") {
    const sec = document.getElementById(`tab-${tabName}`);
    if (window.gsap && sec) {
      gsap.fromTo(
        sec.querySelectorAll(".record-card"),
        { y: 12, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.3, stagger: 0.04, ease: "power2.out", clearProps: "transform" }
      );
    }
  }
}

document.querySelectorAll(".nav-btn[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    switchTab(btn.getAttribute("data-tab"));
  });
});

document.getElementById("btnVolverExpediente").addEventListener("click", () => {
  expedienteActual = null;
  switchTab(previousListTab);
});

document.getElementById("btnPrimaryNew").addEventListener("click", () => {
  if (activeTab === "apartados" || (activeTab === "expediente" && expedienteActual?.tipo === "apartado")) {
    document.getElementById("formNuevoApartado").reset();
    apItems = [];
    renderItemsBuilder("ap", apItems, "apTotal");
    document.getElementById("apPlazoPreview").innerHTML = "Plazo: <strong>--</strong>";
    openModal("modalNuevoApartado");
  } else {
    document.getElementById("formNuevoCredito").reset();
    ncItems = [];
    renderItemsBuilder("nc", ncItems, "credMontoInicial");
    openModal("modalNuevoCredito");
  }
});

// ==========================================
// CONEXIÓN EN TIEMPO REAL CON FIRESTORE
// ==========================================
function iniciarSuscripcionesFirestore() {
  if (unsubCreditos) unsubCreditos();
  if (unsubApartados) unsubApartados();

  const qCreditos = query(collection(db, "clientes_credito"), orderBy("actualizadoEn", "desc"));
  unsubCreditos = onSnapshot(
    qCreditos,
    (snap) => {
      setDbStatus(true, "Base conectada");
      creditosList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderCreditos();
      updateStats();
      if (activeTab === "expediente" && expedienteActual?.tipo === "credito") {
        abrirExpedienteCredito(expedienteActual.id, false);
      }
    },
    (err) => {
      console.error("Error Firestore (clientes_credito):", err);
      setDbStatus(false, "Error de permisos");
      document.getElementById("listCreditos").innerHTML = `
        <div class="empty-state" style="color:var(--red-deep);">
          <strong>Error al conectar con Firestore:</strong> ${err.message}
        </div>
      `;
    }
  );

  const qApartados = query(collection(db, "apartados"), orderBy("creadoEn", "desc"));
  unsubApartados = onSnapshot(
    qApartados,
    (snap) => {
      apartadosList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderApartados();
      updateStats();
      if (activeTab === "expediente" && expedienteActual?.tipo === "apartado") {
        abrirExpedienteApartado(expedienteActual.id, false);
      }
    },
    (err) => {
      console.error("Error Firestore (apartados):", err);
      document.getElementById("listApartados").innerHTML = `
        <div class="empty-state" style="color:var(--red-deep);">
          <strong>Error al cargar apartados:</strong> ${err.message}
        </div>
      `;
    }
  );
}

onAuthStateChanged(auth, async (user) => {
  if (!user) return;
  document.getElementById("userSessionLabel").textContent = user.email;
  cargarSeccionConfiguracion();
  document.getElementById("statFechaHoy").textContent = new Date().toLocaleDateString("es-MX");

  try {
    const snap = await getDoc(doc(db, "usuarios_autorizados", user.uid));
    if (snap.exists() && snap.data().negocio && !localStorage.getItem("nc_business_cfg")) {
      saveBusinessConfig({
        ...defaultConfig,
        nombre: snap.data().negocio
      });
    }
  } catch (e) {
    // Continuar
  }

  iniciarSuscripcionesFirestore();
});

// ==========================================
// TICKET E IMPRESIÓN AUTOMÁTICA
// ==========================================
function construirHTMLTicket(data) {
  const cfg = getBusinessConfig();
  let filasExtra = "";
  let bloqueArticulos = "";

  if (Array.isArray(data.articulos) && data.articulos.length) {
    const rowsHtml = data.articulos
      .map((it) => {
        const sub = Number(it.precio) * Number(it.cantidad);
        return `
          <tr>
            <td>${it.cantidad}x ${it.nombre}</td>
            <td class="num">${money(sub)}</td>
          </tr>
        `;
      })
      .join("");
    bloqueArticulos = `
      <div class="ticket-divider"></div>
      <div class="ticket-bold" style="font-size:10px;">ARTÍCULOS:</div>
      <table class="ticket-items-table">
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  if (data.modulo === "CREDITO") {
    filasExtra = `
      <div class="ticket-row"><span>Saldo ant.:</span><span>${money(data.saldoAnterior)}</span></div>
      <div class="ticket-row ticket-bold"><span>${data.etiquetaMonto}:</span><span>${money(data.monto)}</span></div>
      <div class="ticket-row ticket-bold"><span>SALDO ACT.:</span><span>${money(data.saldoNuevo)}</span></div>
    `;
  } else if (data.modulo === "APARTADO") {
    filasExtra = `
      <div class="ticket-row"><span>Artículo:</span><span>${data.articulo}</span></div>
      <div class="ticket-row"><span>Total:</span><span>${money(data.totalApartado)}</span></div>
      <div class="ticket-row"><span>Plazo:</span><span>${data.plazoTexto}</span></div>
      <div class="ticket-row"><span>Vence:</span><span>${data.fechaVencimiento}</span></div>
      <div class="ticket-divider"></div>
      <div class="ticket-row ticket-bold"><span>${data.etiquetaMonto}:</span><span>${money(data.monto)}</span></div>
      <div class="ticket-row"><span>Abonado:</span><span>${money(data.totalAbonado)}</span></div>
      <div class="ticket-row ticket-bold"><span>RESTANTE:</span><span>${money(data.saldoRestante)}</span></div>
    `;
  }

  return `
    <div class="ticket-box">
      <div class="ticket-center" style="margin-bottom:4px;">
        <img src="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'><rect x='6' y='6' width='108' height='108' rx='26' fill='%230369a1'/><rect x='14' y='14' width='92' height='92' rx='20' fill='none' stroke='%23bae6fd' stroke-width='2.5'/><path d='M24 76V34l24 42V34' fill='none' stroke='%23ffffff' stroke-width='8.5' stroke-linecap='round' stroke-linejoin='round'/><path d='M94 38a24 24 0 1 0 0 34' fill='none' stroke='%23fef08a' stroke-width='8.5' stroke-linecap='round'/><text x='60' y='96' text-anchor='middle' font-family='sans-serif' font-size='13' font-weight='800' letter-spacing='2' fill='%23e0f2fe'>CHILO</text></svg>" alt="Logo Novedades Chilo" style="width:38px; height:38px; object-fit:contain; display:inline-block; border-radius:8px;" />
      </div>
      <div class="ticket-center ticket-bold" style="font-size:11.5px;">${cfg.nombre}</div>
      <div class="ticket-center" style="font-size:9.5px;">SALDOS Y SEGUNDA</div>
      <div class="ticket-center">${cfg.direccion}</div>
      <div class="ticket-center">${cfg.telefono}</div>
      <div class="ticket-divider"></div>
      <div class="ticket-center ticket-bold">${data.tituloOperacion}</div>
      <div class="ticket-row"><span>Folio:</span><span>${data.folio}</span></div>
      <div class="ticket-row"><span>Fecha:</span><span>${data.fecha}</span></div>
      <div class="ticket-row"><span>Cliente:</span><span>${data.cliente}</span></div>
      ${data.telefono ? `<div class="ticket-row"><span>Tel:</span><span>${data.telefono}</span></div>` : ""}
      ${data.concepto ? `<div class="ticket-row"><span>Concepto:</span><span>${data.concepto}</span></div>` : ""}
      ${bloqueArticulos}
      <div class="ticket-divider"></div>
      ${filasExtra}
      <div class="ticket-divider"></div>
      <div class="ticket-center" style="margin-top:4px;">${cfg.pie}</div>
      <div class="ticket-center" style="font-size:9px; margin-top:2px;">Conserve este comprobante</div>
    </div>
  `;
}

function emitirEImprimirTicket(ticketData, autoPrint = true) {
  const html = construirHTMLTicket(ticketData);
  document.getElementById("ticket-print-area").innerHTML = html;
  document.getElementById("ticketModalPreview").innerHTML = html;
  openModal("modalTicket");

  if (autoPrint) {
    setTimeout(() => {
      window.print();
    }, 300);
  }
}

document.getElementById("btnReimprimirTicket").addEventListener("click", () => {
  window.print();
});

document.getElementById("btnLogout").addEventListener("click", async () => {
  if (unsubCreditos) unsubCreditos();
  if (unsubApartados) unsubApartados();
  await signOut(auth);
  window.location.href = "./index.html";
});

function abrirModalConfigTicket() {
  const cfg = getBusinessConfig();
  document.getElementById("cfgNombre").value = cfg.nombre;
  document.getElementById("cfgDireccion").value = cfg.direccion;
  document.getElementById("cfgTelefono").value = cfg.telefono;
  document.getElementById("cfgPie").value = cfg.pie;
  openModal("modalConfig");
}

function getPerfilNegocio() {
  const cfg = getBusinessConfig();
  try {
    const saved = JSON.parse(localStorage.getItem("nc_perfil_negocio") || "{}");
    return {
      negocio: saved.negocio || cfg.nombre || "Novedades Chilo - Saldos y Segunda",
      encargado: saved.encargado || "",
      telefono: saved.telefono || cfg.telefono || "",
      direccion: saved.direccion || cfg.direccion || ""
    };
  } catch {
    return {
      negocio: cfg.nombre,
      encargado: "",
      telefono: cfg.telefono,
      direccion: cfg.direccion
    };
  }
}

function abrirModalPerfilNegocio() {
  const perfil = getPerfilNegocio();
  const emailTxt = document.getElementById("userSessionLabel")?.textContent || auth.currentUser?.email || "Sin sesión";
  const emailEl = document.getElementById("perfilEmailLabel");
  if (emailEl) emailEl.textContent = emailTxt;
  document.getElementById("perfilNegocioNombre").value = perfil.negocio;
  document.getElementById("perfilEncargado").value = perfil.encargado;
  document.getElementById("perfilTelefono").value = perfil.telefono;
  document.getElementById("perfilDireccion").value = perfil.direccion;
  openModal("modalPerfilNegocio");
}

function cargarSeccionConfiguracion() {
  const cfg = getBusinessConfig();
  const perfil = getPerfilNegocio();
  const emailTxt = document.getElementById("userSessionLabel")?.textContent || auth.currentUser?.email || "Sin sesión";

  const secEmail = document.getElementById("secPerfilEmail");
  const secBadge = document.getElementById("cfgSessionBadge");
  if (secEmail) secEmail.textContent = emailTxt;
  if (secBadge) secBadge.textContent = emailTxt;

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val || "";
  };

  setVal("secPerfilNegocio", perfil.negocio);
  setVal("secPerfilEncargado", perfil.encargado);
  setVal("secPerfilTelefono", perfil.telefono);
  setVal("secPerfilDireccion", perfil.direccion);

  setVal("secCfgNombre", cfg.nombre);
  setVal("secCfgDireccion", cfg.direccion);
  setVal("secCfgTelefono", cfg.telefono);
  setVal("secCfgPie", cfg.pie);
}

document.getElementById("formPerfilSeccion")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const negocio = document.getElementById("secPerfilNegocio").value.trim();
  const encargado = document.getElementById("secPerfilEncargado").value.trim();
  const telefono = document.getElementById("secPerfilTelefono").value.trim();
  const direccion = document.getElementById("secPerfilDireccion").value.trim();

  const perfilData = { negocio, encargado, telefono, direccion };
  localStorage.setItem("nc_perfil_negocio", JSON.stringify(perfilData));

  const cfgActual = getBusinessConfig();
  saveBusinessConfig({
    ...cfgActual,
    nombre: negocio || cfgActual.nombre,
    telefono: telefono || cfgActual.telefono,
    direccion: direccion || cfgActual.direccion
  });

  const user = auth.currentUser;
  if (user) {
    try {
      await updateDoc(doc(db, "usuarios_autorizados", user.uid), {
        negocio,
        encargado,
        telefono,
        direccion,
        actualizadoEn: serverTimestamp()
      });
    } catch {
      // Se mantiene guardado localmente si no hay permisos de escritura en usuarios_autorizados
    }
  }
  cargarSeccionConfiguracion();
  alert("Perfil y datos del negocio guardados.");
});

document.getElementById("formTicketSeccion")?.addEventListener("submit", (e) => {
  e.preventDefault();
  saveBusinessConfig({
    nombre: document.getElementById("secCfgNombre").value.trim(),
    direccion: document.getElementById("secCfgDireccion").value.trim(),
    telefono: document.getElementById("secCfgTelefono").value.trim(),
    pie: document.getElementById("secCfgPie").value.trim()
  });
  cargarSeccionConfiguracion();
  alert("Configuración del ticket guardada.");
});

document.getElementById("formPerfilNegocio")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const negocio = document.getElementById("perfilNegocioNombre").value.trim();
  const encargado = document.getElementById("perfilEncargado").value.trim();
  const telefono = document.getElementById("perfilTelefono").value.trim();
  const direccion = document.getElementById("perfilDireccion").value.trim();

  const perfilData = { negocio, encargado, telefono, direccion };
  localStorage.setItem("nc_perfil_negocio", JSON.stringify(perfilData));

  const cfgActual = getBusinessConfig();
  saveBusinessConfig({
    ...cfgActual,
    nombre: negocio || cfgActual.nombre,
    telefono: telefono || cfgActual.telefono,
    direccion: direccion || cfgActual.direccion
  });

  const user = auth.currentUser;
  if (user) {
    try {
      await updateDoc(doc(db, "usuarios_autorizados", user.uid), {
        negocio,
        encargado,
        telefono,
        direccion,
        actualizadoEn: serverTimestamp()
      });
    } catch {
      // Si el documento aún no existe o reglas restringen escritura, se mantiene guardado localmente
    }
  }

  closeModal("modalPerfilNegocio");
});

document.getElementById("formConfig").addEventListener("submit", (e) => {
  e.preventDefault();
  saveBusinessConfig({
    nombre: document.getElementById("cfgNombre").value.trim(),
    direccion: document.getElementById("cfgDireccion").value.trim(),
    telefono: document.getElementById("cfgTelefono").value.trim(),
    pie: document.getElementById("cfgPie").value.trim()
  });
  closeModal("modalConfig");
});

// ==========================================
// SECCIÓN DEDICADA DEL CLIENTE + ACORDEÓN POR FECHA (<ul>)
// ==========================================
function agruparMovimientosPorFecha(docsList) {
  const grupos = new Map();
  docsList.forEach((m) => {
    const key = formatDayKey(m.fecha);
    if (!grupos.has(key)) {
      grupos.set(key, []);
    }
    grupos.get(key).push(m);
  });
  return Array.from(grupos.entries());
}

function renderAcordeonDias(grupos, esApartado = false) {
  if (!grupos.length) {
    return `<div class="empty-state">Sin movimientos registrados aún.</div>`;
  }

  return grupos
    .map(([fechaLabel, items], idx) => {
      const abierta = idx === 0;
      const totalDia = items.reduce((acc, it) => acc + Number(it.monto || 0), 0);

      const ulItems = items
        .map((m) => {
          const saldoLabel = esApartado
            ? `Restante: <strong class="font-num">${money(m.saldoRestante)}</strong>`
            : `Saldo: <strong class="font-num">${money(m.saldoNuevo)}</strong>`;
          return `
            <li>
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                <strong>${m.etiqueta}</strong>
                <span class="font-num" style="font-weight:700; color:var(--blue-deep);">${money(m.monto)}</span>
              </div>
              <div style="color:var(--ink-secondary); margin-top:2px;">
                ${m.concepto || m.nota || "Movimiento"} · <span class="font-num">${formatTimeOnly(m.fecha)}</span> · Folio: <span class="font-num">${m.folio || "-"}</span>
              </div>
              <div style="font-size:0.75rem; color:var(--ink-muted); margin-top:2px;">${saldoLabel}</div>
            </li>
          `;
        })
        .join("");

      return `
        <div class="accordion-item">
          <button type="button" class="accordion-trigger" onclick="toggleAcordeonDia('accPanel-${idx}', 'accIcon-${idx}')">
            <div>
              <div style="text-transform:capitalize;">${fechaLabel}</div>
              <div style="font-size:0.72rem; color:var(--ink-muted); font-weight:600;">
                ${items.length} ${items.length === 1 ? "operación" : "operaciones"} · Total día: <span class="font-num">${money(totalDia)}</span>
              </div>
            </div>
            <span id="accIcon-${idx}" class="material-symbols-rounded icon-md" style="color:var(--blue-deep);">${abierta ? "expand_less" : "expand_more"}</span>
          </button>
          <div id="accPanel-${idx}" class="accordion-panel ${abierta ? "" : "hidden"}">
            <ul class="day-mov-list">
              ${ulItems}
            </ul>
          </div>
        </div>
      `;
    })
    .join("");
}

window.toggleAcordeonDia = (panelId, iconId) => {
  const panel = document.getElementById(panelId);
  const icon = document.getElementById(iconId);
  if (!panel) return;
  const isHidden = panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !isHidden);
  if (icon) icon.textContent = isHidden ? "expand_less" : "expand_more";
  if (isHidden && window.gsap) {
    gsap.fromTo(panel, { opacity: 0, y: -6 }, { opacity: 1, y: 0, duration: 0.22, ease: "power2.out" });
  }
};

window.abrirExpedienteCredito = async (clienteId, cambiarTab = true) => {
  const c = creditosList.find((item) => item.id === clienteId);
  if (!c) return;

  expedienteActual = { tipo: "credito", id: clienteId };
  if (cambiarTab) switchTab("expediente");

  const liquidado = Number(c.saldoActual) <= 0;
  document.getElementById("expTipoBadge").textContent = "CRÉDITO";
  document.getElementById("expTipoBadge").className = `badge ${liquidado ? "badge-green" : "badge-red"}`;

  document.getElementById("expCabecera").innerHTML = `
    <div style="font-size:1.15rem; font-weight:800;">${c.nombre}</div>
    <div style="font-size:0.8rem; color:#fde68a; margin-top:2px;">${c.telefono || "Sin teléfono"} · ${c.ultimoConcepto || "Crédito"}</div>
    <div style="margin-top:10px; display:flex; justify-content:space-between; align-items:baseline;">
      <span style="font-size:0.78rem; opacity:0.85;">Saldo actual</span>
      <span class="font-num" style="font-size:1.3rem; font-weight:700; color:#fde047;">${money(c.saldoActual)}</span>
    </div>
  `;

  document.getElementById("expAcciones").innerHTML = `
    <button type="button" class="btn btn-gray btn-sm" onclick="abrirMovimientoCredito('${c.id}', 'CARGO')"><span class="material-symbols-rounded icon-sm">add_card</span> Sumar saldo</button>
    ${!liquidado ? `
      <button type="button" class="btn btn-orange btn-sm" onclick="abrirMovimientoCredito('${c.id}', 'ABONO')"><span class="material-symbols-rounded icon-sm">payments</span> Registrar abono</button>
      <button type="button" class="btn btn-red btn-sm" style="grid-column:span 2;" onclick="abrirMovimientoCredito('${c.id}', 'LIQUIDACION')"><span class="material-symbols-rounded icon-sm">task_alt</span> Liquidar cuenta</button>
    ` : ""}
  `;

  const cont = document.getElementById("expAcordeonDias");
  cont.innerHTML = `<div class="empty-state">Cargando movimientos por fecha...</div>`;

  try {
    const q = query(collection(db, "clientes_credito", clienteId, "movimientos"), orderBy("fecha", "desc"));
    const snap = await getDocs(q);
    const docsList = snap.docs.map((d) => d.data());
    cont.innerHTML = renderAcordeonDias(agruparMovimientosPorFecha(docsList), false);
  } catch (err) {
    cont.innerHTML = `<div class="empty-state" style="color:var(--red-deep);">Error al cargar expediente: ${err.message}</div>`;
  }
};

window.abrirExpedienteApartado = async (apId, cambiarTab = true) => {
  const ap = apartadosList.find((item) => item.id === apId);
  if (!ap) return;

  expedienteActual = { tipo: "apartado", id: apId };
  if (cambiarTab) switchTab("expediente");

  const liquidado = Number(ap.saldoRestante) <= 0 || ap.estado === "liquidado";
  document.getElementById("expTipoBadge").textContent = `APARTADO · ${ap.folio}`;
  document.getElementById("expTipoBadge").className = `badge ${liquidado ? "badge-green" : "badge-blue"}`;

  document.getElementById("expCabecera").innerHTML = `
    <div style="font-size:1.15rem; font-weight:800;">${ap.cliente}</div>
    <div style="font-size:0.8rem; color:#fed7aa; margin-top:2px;">${ap.articulo} · Vence: <span class="font-num">${formatOnlyDate(ap.fechaVencimiento)}</span></div>
    <div style="margin-top:8px; font-size:0.78rem; opacity:0.9;">
      Total: <span class="font-num">${money(ap.totalApartado)}</span> · Abonado: <span class="font-num">${money(ap.totalAbonado)}</span>
    </div>
    <div style="margin-top:6px; display:flex; justify-content:space-between; align-items:baseline;">
      <span style="font-size:0.78rem; opacity:0.85;">Restante</span>
      <span class="font-num" style="font-size:1.3rem; font-weight:700; color:#fde047;">${money(ap.saldoRestante)}</span>
    </div>
  `;

  document.getElementById("expAcciones").innerHTML = !liquidado
    ? `
      <button type="button" class="btn btn-orange btn-sm" onclick="abrirAbonoApartado('${ap.id}', 'ABONAR')"><span class="material-symbols-rounded icon-sm">payments</span> Abonar apartado</button>
      <button type="button" class="btn btn-red btn-sm" onclick="abrirAbonoApartado('${ap.id}', 'LIQUIDAR')"><span class="material-symbols-rounded icon-sm">task_alt</span> Liquidar apartado</button>
    `
    : `<div class="empty-state" style="grid-column:span 2; padding:10px; color:var(--green-deep); background:var(--surface-green);">Apartado liquidado</div>`;

  const cont = document.getElementById("expAcordeonDias");
  cont.innerHTML = `<div class="empty-state">Cargando abonos por fecha...</div>`;

  try {
    const q = query(collection(db, "apartados", apId, "movimientos"), orderBy("fecha", "desc"));
    const snap = await getDocs(q);
    const docsList = snap.docs.map((d) => d.data());
    cont.innerHTML = renderAcordeonDias(agruparMovimientosPorFecha(docsList), true);
  } catch (err) {
    cont.innerHTML = `<div class="empty-state" style="color:var(--red-deep);">Error al cargar pagos: ${err.message}</div>`;
  }
};

// ==========================================
// MÓDULO 1: CRÉDITOS
// ==========================================
document.getElementById("formNuevoCredito").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btnSubmitNuevoCredito");
  btn.disabled = true;
  btn.textContent = "Guardando...";

  try {
    const user = auth.currentUser || await waitForAuthReady();
    if (!user) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");

    const nombre = document.getElementById("credNombre").value.trim();
    const telefono = document.getElementById("credTelefono").value.trim();
    const montoInicial = parseFloat(document.getElementById("credMontoInicial").value);
    const concepto = document.getElementById("credConcepto").value.trim();
    const folio = generarFolio("CR");

    const clienteRef = await addDoc(collection(db, "clientes_credito"), {
      nombre,
      telefono,
      ultimoConcepto: concepto,
      saldoActual: montoInicial,
      creadoPor: user.uid,
      creadoEn: serverTimestamp(),
      actualizadoEn: serverTimestamp()
    });

    const articulosSnapshot = [...ncItems];
    await addDoc(collection(db, "clientes_credito", clienteRef.id, "movimientos"), {
      folio,
      tipo: "ALTA_CREDITO",
      etiqueta: "Apertura de crédito",
      concepto,
      articulos: articulosSnapshot,
      monto: montoInicial,
      saldoAnterior: 0,
      saldoNuevo: montoInicial,
      usuarioUid: user.uid,
      fecha: serverTimestamp()
    });

    ncItems = [];
    renderItemsBuilder("nc", ncItems, "credMontoInicial");
    closeModal("modalNuevoCredito");

    emitirEImprimirTicket({
      modulo: "CREDITO",
      tituloOperacion: "APERTURA DE CRÉDITO",
      folio,
      fecha: formatDate(null),
      cliente: nombre,
      telefono,
      concepto,
      articulos: articulosSnapshot,
      saldoAnterior: 0,
      etiquetaMonto: "Crédito inicial",
      monto: montoInicial,
      saldoNuevo: montoInicial
    }, true);
  } catch (err) {
    alert("Error al guardar crédito: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Guardar e imprimir";
  }
});

window.abrirMovimientoCredito = (clienteId, tipo) => {
  const c = creditosList.find((item) => item.id === clienteId);
  if (!c) return;

  document.getElementById("formMovimientoCredito").reset();
  movItems = [];
  renderItemsBuilder("mov", movItems, "movMonto");
  document.getElementById("movClienteId").value = clienteId;
  document.getElementById("movTipo").value = tipo;
  document.getElementById("movClienteInfo").innerHTML = `
    <strong>Cliente:</strong> ${c.nombre}<br>
    <strong>Saldo actual:</strong> <span class="font-num">${money(c.saldoActual)}</span>
  `;

  const inputMonto = document.getElementById("movMonto");
  const inputConcepto = document.getElementById("movConcepto");
  inputMonto.readOnly = false;
  inputMonto.removeAttribute("max");

  const builderEl = document.getElementById("movItemsBuilder");
  if (builderEl) builderEl.classList.toggle("hidden", tipo !== "CARGO");
  if (tipo === "CARGO") {
    document.getElementById("movCreditoTitulo").textContent = "Sumar saldo";
    document.getElementById("movMontoLabel").textContent = "Monto a sumar ($) *";
    inputConcepto.value = "Compra adicional";
  } else if (tipo === "ABONO") {
    document.getElementById("movCreditoTitulo").textContent = "Registrar abono";
    document.getElementById("movMontoLabel").textContent = "Monto del abono ($) *";
    inputMonto.max = c.saldoActual;
    inputConcepto.value = "Abono a cuenta";
  } else if (tipo === "LIQUIDACION") {
    document.getElementById("movCreditoTitulo").textContent = "Liquidar cuenta";
    document.getElementById("movMontoLabel").textContent = "Monto a liquidar ($)";
    inputMonto.value = Number(c.saldoActual).toFixed(2);
    inputMonto.readOnly = true;
    inputConcepto.value = "Liquidación total";
  }

  openModal("modalMovimientoCredito");
};

document.getElementById("formMovimientoCredito").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser || await waitForAuthReady();
  if (!user) {
    alert("Tu sesión expiró. Vuelve a iniciar sesión.");
    return;
  }

  const clienteId = document.getElementById("movClienteId").value;
  const tipo = document.getElementById("movTipo").value;
  const monto = parseFloat(document.getElementById("movMonto").value);
  const concepto = document.getElementById("movConcepto").value.trim();
  const c = creditosList.find((item) => item.id === clienteId);
  if (!c) return;

  const saldoAnterior = Number(c.saldoActual);
  let saldoNuevo = saldoAnterior;
  let tituloOperacion = "";
  let etiquetaMonto = "";

  if (tipo === "CARGO") {
    saldoNuevo = saldoAnterior + monto;
    tituloOperacion = "CARGO A CRÉDITO";
    etiquetaMonto = "Monto sumado";
  } else if (tipo === "ABONO") {
    if (monto > saldoAnterior) {
      alert("El abono no puede ser mayor al saldo actual.");
      return;
    }
    saldoNuevo = Math.max(0, saldoAnterior - monto);
    tituloOperacion = saldoNuevo === 0 ? "LIQUIDACIÓN DE CRÉDITO" : "ABONO A CRÉDITO";
    etiquetaMonto = "Abono recibido";
  } else if (tipo === "LIQUIDACION") {
    saldoNuevo = 0;
    tituloOperacion = "LIQUIDACIÓN TOTAL";
    etiquetaMonto = "Pago liquidación";
  }

  const folio = generarFolio("CR");

  try {
    await updateDoc(doc(db, "clientes_credito", clienteId), {
      saldoActual: saldoNuevo,
      ultimoConcepto: concepto,
      actualizadoEn: serverTimestamp()
    });

    const movArticulosSnapshot = tipo === "CARGO" ? [...movItems] : [];
    await addDoc(collection(db, "clientes_credito", clienteId, "movimientos"), {
      folio,
      tipo,
      etiqueta: tituloOperacion,
      concepto,
      articulos: movArticulosSnapshot,
      monto,
      saldoAnterior,
      saldoNuevo,
      usuarioUid: user.uid,
      fecha: serverTimestamp()
    });

    movItems = [];
    renderItemsBuilder("mov", movItems, "movMonto");
    closeModal("modalMovimientoCredito");

    if (activeTab === "expediente" && expedienteActual?.id === clienteId) {
      abrirExpedienteCredito(clienteId, false);
    }

    emitirEImprimirTicket({
      modulo: "CREDITO",
      tituloOperacion,
      folio,
      fecha: formatDate(null),
      cliente: c.nombre,
      telefono: c.telefono || "",
      concepto,
      articulos: movArticulosSnapshot,
      saldoAnterior,
      etiquetaMonto,
      monto,
      saldoNuevo
    }, true);
  } catch (err) {
    alert("Error al registrar movimiento: " + err.message);
  }
});

// ==========================================
// MÓDULO 2: APARTADOS
// ==========================================
function calcularPlazoApartado(total) {
  if (total < 1000) {
    return { dias: 15, texto: "15 días (menor a $1,000)" };
  }
  return { dias: 30, texto: "30 días ($1,000 o más)" };
}

document.getElementById("apTotal").addEventListener("input", (e) => {
  const total = parseFloat(e.target.value) || 0;
  const preview = document.getElementById("apPlazoPreview");
  if (total <= 0) {
    preview.innerHTML = "Plazo: <strong>--</strong>";
    return;
  }
  const plazo = calcularPlazoApartado(total);
  const vence = new Date();
  vence.setDate(vence.getDate() + plazo.dias);
  preview.innerHTML = `Plazo: <strong>${plazo.texto}</strong> · Vence: <strong class="font-num">${vence.toLocaleDateString("es-MX")}</strong>`;
});

document.getElementById("formNuevoApartado").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btnSubmitNuevoApartado");
  btn.disabled = true;
  btn.textContent = "Guardando...";

  try {
    const user = auth.currentUser || await waitForAuthReady();
    if (!user) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");

    const cliente = document.getElementById("apCliente").value.trim();
    const telefono = document.getElementById("apTelefono").value.trim();
    const articulo = document.getElementById("apArticulo").value.trim();
    const totalApartado = parseFloat(document.getElementById("apTotal").value);
    const anticipo = parseFloat(document.getElementById("apAnticipo").value);

    if (anticipo > totalApartado) {
      alert("El anticipo no puede ser mayor al precio total.");
      return;
    }

    const plazo = calcularPlazoApartado(totalApartado);
    const fechaInicio = new Date();
    const fechaVenc = new Date();
    fechaVenc.setDate(fechaInicio.getDate() + plazo.dias);

    const saldoRestante = Math.max(0, totalApartado - anticipo);
    const estado = saldoRestante === 0 ? "liquidado" : "activo";
    const folio = generarFolio("AP");

    const apArticulosSnapshot = [...apItems];
    const apRef = await addDoc(collection(db, "apartados"), {
      folio,
      cliente,
      telefono,
      articulo,
      articulos: apArticulosSnapshot,
      totalApartado,
      anticipoInicial: anticipo,
      totalAbonado: anticipo,
      saldoRestante,
      plazoDias: plazo.dias,
      plazoTexto: plazo.texto,
      fechaInicio: Timestamp.fromDate(fechaInicio),
      fechaVencimiento: Timestamp.fromDate(fechaVenc),
      estado,
      creadoPor: user.uid,
      creadoEn: serverTimestamp()
    });

    await addDoc(collection(db, "apartados", apRef.id, "movimientos"), {
      folio,
      tipo: "ANTICIPO_INICIAL",
      etiqueta: "Anticipo inicial",
      nota: "Anticipo inicial",
      articulos: apArticulosSnapshot,
      monto: anticipo,
      saldoRestante,
      usuarioUid: user.uid,
      fecha: serverTimestamp()
    });

    apItems = [];
    renderItemsBuilder("ap", apItems, "apTotal");
    closeModal("modalNuevoApartado");

    emitirEImprimirTicket({
      modulo: "APARTADO",
      tituloOperacion: saldoRestante === 0 ? "APARTADO LIQUIDADO" : "NUEVO APARTADO",
      folio,
      fecha: formatDate(null),
      cliente,
      telefono,
      articulo,
      articulos: apArticulosSnapshot,
      totalApartado,
      plazoTexto: `${plazo.dias} días`,
      fechaVencimiento: fechaVenc.toLocaleDateString("es-MX"),
      etiquetaMonto: "Anticipo dejado",
      monto: anticipo,
      totalAbonado: anticipo,
      saldoRestante
    }, true);
  } catch (err) {
    alert("Error al registrar apartado: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Guardar e imprimir";
  }
});

window.abrirAbonoApartado = (apId, tipo) => {
  const ap = apartadosList.find((item) => item.id === apId);
  if (!ap) return;

  document.getElementById("formAbonoApartado").reset();
  document.getElementById("apId").value = apId;
  document.getElementById("apTipoMov").value = tipo;
  document.getElementById("apDetalleInfo").innerHTML = `
    <strong>Folio:</strong> <span class="font-num">${ap.folio}</span> · <strong>${ap.cliente}</strong><br>
    <strong>Artículo:</strong> ${ap.articulo}<br>
    <strong>Restante:</strong> <span class="font-num">${money(ap.saldoRestante)}</span>
  `;

  const inputMonto = document.getElementById("apMontoAbono");
  const inputNota = document.getElementById("apNotaAbono");
  inputMonto.readOnly = false;
  inputMonto.removeAttribute("max");

  if (tipo === "LIQUIDAR") {
    document.getElementById("abonoApartadoTitulo").textContent = "Liquidar apartado";
    inputMonto.value = Number(ap.saldoRestante).toFixed(2);
    inputMonto.readOnly = true;
    inputNota.value = "Liquidación de apartado";
  } else {
    document.getElementById("abonoApartadoTitulo").textContent = "Abonar a apartado";
    inputMonto.max = ap.saldoRestante;
    inputNota.value = "Abono a apartado";
  }

  openModal("modalAbonoApartado");
};

document.getElementById("formAbonoApartado").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser || await waitForAuthReady();
  if (!user) {
    alert("Tu sesión expiró. Vuelve a iniciar sesión.");
    return;
  }

  const apId = document.getElementById("apId").value;
  const monto = parseFloat(document.getElementById("apMontoAbono").value);
  const nota = document.getElementById("apNotaAbono").value.trim();
  const ap = apartadosList.find((item) => item.id === apId);
  if (!ap) return;

  if (monto > ap.saldoRestante) {
    alert("El monto no puede superar el saldo restante.");
    return;
  }

  const nuevoTotalAbonado = Number(ap.totalAbonado) + monto;
  const nuevoRestante = Math.max(0, Number(ap.saldoRestante) - monto);
  const nuevoEstado = nuevoRestante === 0 ? "liquidado" : "activo";
  const folioMov = generarFolio("AP");

  try {
    await updateDoc(doc(db, "apartados", apId), {
      totalAbonado: nuevoTotalAbonado,
      saldoRestante: nuevoRestante,
      estado: nuevoEstado
    });

    await addDoc(collection(db, "apartados", apId, "movimientos"), {
      folio: folioMov,
      tipo: nuevoRestante === 0 ? "LIQUIDACION" : "ABONO",
      etiqueta: nuevoRestante === 0 ? "Liquidación de apartado" : "Abono a apartado",
      nota,
      monto,
      saldoRestante: nuevoRestante,
      usuarioUid: user.uid,
      fecha: serverTimestamp()
    });

    closeModal("modalAbonoApartado");

    if (activeTab === "expediente" && expedienteActual?.id === apId) {
      abrirExpedienteApartado(apId, false);
    }

    emitirEImprimirTicket({
      modulo: "APARTADO",
      tituloOperacion: nuevoRestante === 0 ? "LIQUIDACIÓN DE APARTADO" : "ABONO A APARTADO",
      folio: `${ap.folio} (${folioMov})`,
      fecha: formatDate(null),
      cliente: ap.cliente,
      telefono: ap.telefono || "",
      articulo: ap.articulo,
      totalApartado: ap.totalApartado,
      plazoTexto: `${ap.plazoDias} días`,
      fechaVencimiento: formatOnlyDate(ap.fechaVencimiento),
      etiquetaMonto: nuevoRestante === 0 ? "Pago liquidación" : "Abono recibido",
      monto,
      totalAbonado: nuevoTotalAbonado,
      saldoRestante: nuevoRestante
    }, true);
  } catch (err) {
    alert("Error al abonar apartado: " + err.message);
  }
});

// ==========================================
// RENDERIZADO DE CRÉDITOS, APARTADOS Y ESTADÍSTICAS
// ==========================================
function renderCreditos() {
  const term = document.getElementById("searchCreditos").value.toLowerCase();
  const filtered = creditosList.filter((c) => {
    const matchText =
      c.nombre.toLowerCase().includes(term) ||
      (c.telefono && c.telefono.toLowerCase().includes(term)) ||
      (c.ultimoConcepto && c.ultimoConcepto.toLowerCase().includes(term));
    const matchFilter = credFilter === "todos" || Number(c.saldoActual) > 0;
    return matchText && matchFilter;
  });

  const container = document.getElementById("listCreditos");
  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">No hay clientes a crédito para mostrar.</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((c) => {
      const liquidado = Number(c.saldoActual) <= 0;
      return `
        <article class="record-card clickable-card" onclick="abrirExpedienteCredito('${c.id}')">
          <div class="record-top">
            <div>
              <div class="record-title">${c.nombre}</div>
              <div class="record-sub"><span class="font-num">${c.telefono || "Sin teléfono"}</span> · ${c.ultimoConcepto || "Crédito"}</div>
            </div>
            <span class="badge ${liquidado ? "badge-green" : "badge-red"}">
              ${liquidado ? "Liquidado" : "Pendiente"}
            </span>
          </div>

          <div class="record-balance-line">
            <span class="balance-caption">Saldo actual</span>
            <span class="balance-num font-num">${money(c.saldoActual)}</span>
          </div>

          <div class="card-open-hint">
            <span style="display:inline-flex; align-items:center; gap:5px;"><span class="material-symbols-rounded icon-sm">person</span> Ver datos y movimientos</span>
            <span class="material-symbols-rounded icon-sm">chevron_right</span>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderApartados() {
  const term = document.getElementById("searchApartados").value.toLowerCase();
  const filtered = apartadosList.filter((a) => {
    const matchText =
      a.cliente.toLowerCase().includes(term) ||
      a.articulo.toLowerCase().includes(term) ||
      a.folio.toLowerCase().includes(term);
    const matchFilter = apFilter === "todos" || Number(a.saldoRestante) > 0;
    return matchText && matchFilter;
  });

  const container = document.getElementById("listApartados");
  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">No hay apartados para mostrar.</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((a) => {
      const liquidado = Number(a.saldoRestante) <= 0 || a.estado === "liquidado";
      const fechaVencDate = toDateObj(a.fechaVencimiento);
      const vencido = !liquidado && fechaVencDate < new Date();

      return `
        <article class="record-card clickable-card" onclick="abrirExpedienteApartado('${a.id}')">
          <div class="record-top">
            <div>
              <div class="record-title">${a.cliente}</div>
              <div class="record-sub">${a.articulo} · <strong class="font-num">${a.folio}</strong></div>
            </div>
            <span class="badge ${liquidado ? "badge-green" : (vencido ? "badge-red" : "badge-blue")}">
              ${liquidado ? "Liquidado" : (vencido ? "Vencido" : `${a.plazoDias} días`)}
            </span>
          </div>

          <div class="record-balance-line">
            <span class="balance-caption">Total: <span class="font-num">${money(a.totalApartado)}</span> · Abonado: <span class="font-num">${money(a.totalAbonado)}</span></span>
            <span class="balance-num blue font-num">${money(a.saldoRestante)}</span>
          </div>

          <div class="record-foot-info">
            <span class="font-num">${a.telefono || "Sin teléfono"}</span>
            <span>Vence: <strong class="font-num">${formatOnlyDate(a.fechaVencimiento)}</strong></span>
          </div>

          <div class="card-open-hint">
            <span style="display:inline-flex; align-items:center; gap:5px;"><span class="material-symbols-rounded icon-sm">receipt_long</span> Ver datos y pagos</span>
            <span class="material-symbols-rounded icon-sm">chevron_right</span>
          </div>
        </article>
      `;
    })
    .join("");
}

function updateStats() {
  const totalClientes = creditosList.length;
  const totalCreditos = creditosList.reduce((acc, c) => acc + Number(c.saldoActual || 0), 0);
  const credPendientes = creditosList.filter((c) => Number(c.saldoActual) > 0).length;
  const credLiquidados = creditosList.filter((c) => Number(c.saldoActual) <= 0).length;

  const activos = apartadosList.filter((a) => Number(a.saldoRestante) > 0);
  const totalApartados = activos.reduce((acc, a) => acc + Number(a.saldoRestante || 0), 0);
  const apVencidos = activos.filter((a) => toDateObj(a.fechaVencimiento) < new Date()).length;
  const apEnPlazo = activos.length - apVencidos;
  const apLiquidados = apartadosList.filter((a) => Number(a.saldoRestante) <= 0 || a.estado === "liquidado").length;

  document.getElementById("statClientes").textContent = totalClientes;
  document.getElementById("statSaldoCreditos").textContent = money(totalCreditos);
  document.getElementById("statApartadosActivos").textContent = activos.length;
  document.getElementById("statSaldoApartados").textContent = money(totalApartados);
  document.getElementById("statCarteraTotal").textContent = money(totalCreditos + totalApartados);
  document.getElementById("statLiquidadas").textContent = credLiquidados + apLiquidados;

  const elCredPend = document.getElementById("statCredPendientes");
  const elCredLiq = document.getElementById("statCredLiquidados");
  const elApPlazo = document.getElementById("statApEnPlazo");
  const elApVenc = document.getElementById("statApVencidos");
  const elApLiq = document.getElementById("statApLiquidados");
  if (elCredPend) elCredPend.textContent = credPendientes;
  if (elCredLiq) elCredLiq.textContent = credLiquidados;
  if (elApPlazo) elApPlazo.textContent = apEnPlazo;
  if (elApVenc) elApVenc.textContent = apVencidos;
  if (elApLiq) elApLiq.textContent = apLiquidados;
  renderHistorialGeneral();
}

document.querySelectorAll("[data-cred-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-cred-filter]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    credFilter = btn.getAttribute("data-cred-filter");
    renderCreditos();
  });
});

document.querySelectorAll("[data-ap-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-ap-filter]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    apFilter = btn.getAttribute("data-ap-filter");
    renderApartados();
  });
});

document.getElementById("searchCreditos").addEventListener("input", renderCreditos);
document.getElementById("searchApartados").addEventListener("input", renderApartados);

saveBusinessConfig(getBusinessConfig());


document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) {
      closeModal(backdrop.id);
    }
  });
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    document.querySelectorAll(".modal-backdrop:not(.hidden)").forEach((backdrop) => {
      closeModal(backdrop.id);
    });
  }
});


function construirHistorialGeneral() {
  const itemsCred = creditosList.map((c) => {
    const dt = toDateObj(c.actualizadoEn || c.creadoEn);
    const saldo = Number(c.saldoActual || 0);
    return {
      id: c.id,
      tipo: "credito",
      tipoLabel: "Crédito",
      cliente: c.nombre || "Sin nombre",
      telefono: c.telefono || "",
      detalle: c.ultimoConcepto || "Crédito",
      folio: `CR-${c.id.slice(-5).toUpperCase()}`,
      saldo,
      estadoTexto: saldo <= 0 ? "Liquidado" : "Pendiente",
      badgeClass: saldo <= 0 ? "badge-green" : "badge-red",
      fechaDate: dt,
      fechaTexto: formatOnlyDate(dt)
    };
  });

  const itemsAp = apartadosList.map((a) => {
    const dt = toDateObj(a.creadoEn || a.fechaInicio);
    const saldo = Number(a.saldoRestante || 0);
    const liquidado = saldo <= 0 || a.estado === "liquidado";
    const vencido = !liquidado && toDateObj(a.fechaVencimiento) < new Date();
    return {
      id: a.id,
      tipo: "apartado",
      tipoLabel: "Apartado",
      cliente: a.cliente || "Sin nombre",
      telefono: a.telefono || "",
      detalle: a.articulo || "Apartado",
      folio: a.folio || "AP",
      saldo,
      estadoTexto: liquidado ? "Liquidado" : (vencido ? "Vencido" : `${a.plazoDias || 15} días`),
      badgeClass: liquidado ? "badge-green" : (vencido ? "badge-red" : "badge-blue"),
      fechaDate: dt,
      fechaTexto: formatOnlyDate(dt)
    };
  });

  const term = (document.getElementById("searchHistorial")?.value || "").trim().toLowerCase();
  let combinado = [...itemsCred, ...itemsAp].filter((item) => {
    const matchTipo = histTipoFilter === "todos" || item.tipo === histTipoFilter;
    const matchTerm =
      !term ||
      item.cliente.toLowerCase().includes(term) ||
      item.detalle.toLowerCase().includes(term) ||
      item.folio.toLowerCase().includes(term) ||
      item.telefono.toLowerCase().includes(term);
    return matchTipo && matchTerm;
  });

  combinado.sort((a, b) => {
    if (histSortOrder === "antiguos") return a.fechaDate - b.fechaDate;
    if (histSortOrder === "saldo_desc") return b.saldo - a.saldo;
    if (histSortOrder === "nombre_asc") return a.cliente.localeCompare(b.cliente, "es");
    return b.fechaDate - a.fechaDate;
  });

  return combinado;
}

window.abrirDesdeHistorial = (tipo, id) => {
  if (tipo === "apartado") {
    abrirExpedienteApartado(id, true);
  } else {
    abrirExpedienteCredito(id, true);
  }
};

function renderHistorialGeneral() {
  const grid = document.getElementById("gridHistorialGeneral");
  const countBadge = document.getElementById("histTotalCount");
  if (!grid) return;

  const lista = construirHistorialGeneral();
  if (countBadge) {
    countBadge.textContent = `${lista.length} ${lista.length === 1 ? "registro" : "registros"}`;
  }

  if (!lista.length) {
    grid.innerHTML = `<div class="empty-state">No hay apartados ni créditos que coincidan con el filtro.</div>`;
    return;
  }

  grid.innerHTML = lista
    .map((item) => {
      const iconName = item.tipo === "apartado" ? "inventory_2" : "credit_card";
      const valColor = item.tipo === "apartado" ? "var(--blue-deep)" : "var(--red-deep)";
      return `
        <article class="history-card" onclick="abrirDesdeHistorial('${item.tipo}', '${item.id}')">
          <div class="history-card-header">
            <div>
              <div class="history-client">${item.cliente}</div>
              <div class="history-meta">${item.detalle} · <span class="font-num">${item.folio}</span></div>
            </div>
            <span class="badge ${item.badgeClass}">${item.estadoTexto}</span>
          </div>

          <div class="history-metrics">
            <div>
              <div class="history-metric-label">Tipo</div>
              <div class="history-metric-val" style="font-size:0.86rem; display:inline-flex; align-items:center; gap:4px;">
                <span class="material-symbols-rounded icon-sm">${iconName}</span>
                ${item.tipoLabel}
              </div>
            </div>
            <div style="text-align:right;">
              <div class="history-metric-label">Saldo</div>
              <div class="history-metric-val font-num" style="color:${valColor};">${money(item.saldo)}</div>
            </div>
          </div>

          <div class="history-card-footer">
            <span class="font-num">${item.fechaTexto}</span>
            <span style="display:inline-flex; align-items:center; gap:3px; font-weight:700; color:var(--blue-deep);">
              Expediente <span class="material-symbols-rounded icon-sm">chevron_right</span>
            </span>
          </div>
        </article>
      `;
    })
    .join("");
}


document.querySelectorAll("[data-hist-tipo]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-hist-tipo]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    histTipoFilter = btn.getAttribute("data-hist-tipo");
    renderHistorialGeneral();
  });
});

document.getElementById("sortHistorial")?.addEventListener("change", (e) => {
  histSortOrder = e.target.value;
  renderHistorialGeneral();
});

document.getElementById("searchHistorial")?.addEventListener("input", renderHistorialGeneral);


let ncItems = [];
let movItems = [];
let apItems = [];

function renderItemsBuilder(targetPrefix, itemsArr, montoInputId) {
  const listEl = document.getElementById(`${targetPrefix}ItemsList`);
  const countEl = document.getElementById(`${targetPrefix}ItemsCount`);
  const totalCant = itemsArr.reduce((acc, it) => acc + Number(it.cantidad || 1), 0);
  if (countEl) {
    countEl.textContent = `${totalCant} ${totalCant === 1 ? "art." : "arts."}`;
  }
  if (!listEl) return;

  if (!itemsArr.length) {
    listEl.innerHTML = "";
    return;
  }

  listEl.innerHTML = itemsArr
    .map((it, idx) => {
      const subtotal = Number(it.precio) * Number(it.cantidad);
      return `
        <div class="added-item-row">
          <div class="added-item-main">
            <div class="added-item-name">${it.nombre}</div>
            <div class="added-item-meta font-num">${it.cantidad} × ${money(it.precio)}</div>
          </div>
          <div class="added-item-right">
            <strong class="font-num">${money(subtotal)}</strong>
            <button type="button" class="btn-remove-item" onclick="quitarItemCarrito('${targetPrefix}', ${idx}, '${montoInputId}')" title="Quitar">&times;</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function sincronizarMontoConItems(itemsArr, montoInputId) {
  if (!itemsArr.length) return;
  const total = itemsArr.reduce((acc, it) => acc + Number(it.precio) * Number(it.cantidad), 0);
  const montoInput = document.getElementById(montoInputId);
  if (montoInput && !montoInput.readOnly) {
    montoInput.value = total.toFixed(2);
    montoInput.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (montoInputId === "apTotal") {
    const artInput = document.getElementById("apArticulo");
    if (artInput) {
      artInput.value = itemsArr.map((it) => `${it.cantidad}x ${it.nombre}`).join(", ");
    }
  }
}

window.quitarItemCarrito = (targetPrefix, idx, montoInputId) => {
  const arr = targetPrefix === "nc" ? ncItems : (targetPrefix === "ap" ? apItems : movItems);
  arr.splice(idx, 1);
  renderItemsBuilder(targetPrefix, arr, montoInputId);
  sincronizarMontoConItems(arr, montoInputId);
};

function setupItemAdder(targetPrefix, itemsArr, montoInputId) {
  const btnSuffix = targetPrefix === "nc" ? "Nc" : (targetPrefix === "ap" ? "Ap" : "Mov");
  const btn = document.getElementById(`btnAdd${btnSuffix}Item`);
  const nomInput = document.getElementById(`${targetPrefix}ProdNombre`);
  const preInput = document.getElementById(`${targetPrefix}ProdPrecio`);
  const canInput = document.getElementById(`${targetPrefix}ProdCant`);
  if (!btn || !nomInput || !preInput || !canInput) return;

  btn.addEventListener("click", () => {
    const nombre = nomInput.value.trim();
    const precio = parseFloat(preInput.value);
    const cantidad = parseInt(canInput.value, 10) || 1;

    if (!nombre) {
      alert("Escribe el nombre del producto.");
      nomInput.focus();
      return;
    }
    if (isNaN(precio) || precio <= 0) {
      alert("Ingresa un precio válido mayor a 0.");
      preInput.focus();
      return;
    }
    if (cantidad <= 0) {
      alert("Ingresa una cantidad válida.");
      canInput.focus();
      return;
    }

    itemsArr.push({ nombre, precio, cantidad });
    nomInput.value = "";
    preInput.value = "";
    canInput.value = "1";
    renderItemsBuilder(targetPrefix, itemsArr, montoInputId);
    sincronizarMontoConItems(itemsArr, montoInputId);
    nomInput.focus();
  });
}

setupItemAdder("nc", ncItems, "credMontoInicial");
setupItemAdder("mov", movItems, "movMonto");
setupItemAdder("ap", apItems, "apTotal");
