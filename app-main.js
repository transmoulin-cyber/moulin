import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.0/firebase-app.js";
import { getDatabase, ref, set, onValue, update, push } from "https://www.gstatic.com/firebasejs/10.7.0/firebase-database.js";

// ============================================
// CONFIGURACIÓN FIREBASE
// ============================================
const firebaseConfig = {
    apiKey: "AIzaSyCAsCocDQjimpjNo5l2oHTGO82XNTG7tzY",
    authDomain: "transporte-moulin.firebaseapp.com",
    databaseURL: "https://transporte-moulin-default-rtdb.firebaseio.com",
    projectId: "transporte-moulin",
    storageBucket: "transporte-moulin.firebasestorage.app",
    messagingSenderId: "1022730425566",
    appId: "1:1022730425566:web:1ec5b014b71d14ce579e4f"
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);
window.db = db;

// ============================================
// SESIÓN
// ============================================
const sesion = JSON.parse(sessionStorage.getItem('moulin_sesion'));
if (!sesion) {
    alert("No hay sesión activa");
    window.location.href = window.location.pathname.split('/').pop();
}

const PREFIJO_BASE = (sesion.prefijo || "RECON").toUpperCase();
const PREFIJO = (["TODO", "ADM", "REC"].includes(PREFIJO_BASE)) ? "RECON" : PREFIJO_BASE;
const NOMBRE_OP = sesion.nombre || "Operador";
const ES_ADMIN = ["TODO", "ADM"].includes(PREFIJO_BASE);
const NOMBRE_SUCURSAL = PREFIJO_BASE;

const PRECIOS_BASE = { "Bulto": 20000, "Pallet": 200000, "Sobre": 17000, "Caja": 20000 };

// ============================================
// ESTADO GLOBAL
// ============================================
window.historialGlobal = [];
window.clientesGlobal = [];
window.retirosGlobal = [];
window.repartidoresGlobal = [];
window.planillasGlobal = [];
window.pagosCtaCteGlobal = [];
window.filtroEstadoActual = 'todos';
window.datosParaExcel = [];
window.retiroAsociadoActual = null;
let proximoNumero = 1001;
let proximoRetiro = 1;
let clienteExportarActual = null;

// ============================================
// TABS
// ============================================
document.querySelectorAll('.nav-tabs button').forEach(btn => {
    btn.onclick = () => {
        document.querySelectorAll('.nav-tabs button, .tab-content').forEach(el => el.classList.remove('active'));
        btn.classList.add('active');
        const tabId = btn.getAttribute('data-tab');
        const tabEl = document.getElementById(tabId);
        if (tabEl) tabEl.classList.add('active');

        if (tabId === 'tab-retiros') window.renderRetiros();
        if (tabId === 'tab-repartidores') window.renderRepartidores();
        if (tabId === 'tab-ctacte') window.renderTablaClientes();
    };
});

// ============================================
// LISTENERS FIREBASE
// ============================================

// --- GUÍAS ---
onValue(ref(db, 'moulin/guias'), (snapshot) => {
    try {
        const data = snapshot.val();
        window.historialGlobal = data
            ? Object.entries(data).map(([id, val]) => ({ ...val, firebaseID: id })).reverse()
            : [];

        const misGuias = window.historialGlobal.filter(g => g?.num?.startsWith(PREFIJO));
        if (misGuias.length > 0) {
            const nros = misGuias.map(g => {
                const partes = g.num.split('-');
                return partes.length > 1 ? parseInt(partes[1]) : 0;
            }).filter(n => !isNaN(n));
            proximoNumero = nros.length > 0 ? Math.max(...nros) + 1 : 1001;
        } else {
            proximoNumero = 1001;
        }

        const display = document.getElementById('display_guia');
        if (display) display.innerText = `${PREFIJO}-${String(proximoNumero).padStart(5, '0')}`;

        window.actualizarFiltroLocalidades();
        window.renderHistorial();
        if (document.getElementById('tab-ctacte')?.classList.contains('active')) {
            window.renderTablaClientes();
        }
    } catch (e) {
        console.error("Error en listener guías:", e);
    }
});

// --- PLANILLAS / LOTES ---
onValue(ref(db, 'moulin/planillas'), (snapshot) => {
    const data = snapshot.val();
    window.planillasGlobal = data ? Object.entries(data).map(([id, val]) => ({ ...val, firebaseID: id })) : [];
});

// --- CLIENTES ---
onValue(ref(db, 'moulin/clientes'), (snapshot) => {
    const data = snapshot.val();
    window.clientesGlobal = data ? Object.entries(data).map(([key, val]) => ({
        key,
        nombre: (val.nombre || val.n || key.replace(/_/g, ' ')).toUpperCase().trim(),
        direccion: val.direccion || val.d || '',
        localidad: val.localidad || val.l || '',
        telefono: val.telefono || val.t || '',
        cbu: val.cbu || val.alias || '',
        ultimoCierre: val.ultimoCierre || '-',
        saldoAnterior: Number(val.saldoAnterior || 0)
    })) : [];

    const optionsHTML = window.clientesGlobal
        .filter(c => c.nombre)
        .map(c => `<option value="${c.nombre}">`)
        .join('');

    const listaDL = document.getElementById('lista_clientes');
    if (listaDL) listaDL.innerHTML = optionsHTML;

    const listaCtaCte = document.getElementById('lista_clientes_ctacte');
    if (listaCtaCte) listaCtaCte.innerHTML = optionsHTML;

    const badge = document.getElementById('badge-clientes');
    if (badge) badge.innerText = window.clientesGlobal.length;

    window.renderTablaClientes();
});

// --- REPARTIDORES ---
onValue(ref(db, 'moulin/repartidores'), (snapshot) => {
    const data = snapshot.val();
    window.repartidoresGlobal = data
        ? Object.entries(data).map(([id, val]) => ({ ...val, firebaseID: id }))
        : [];

    const visibles = window.repartidoresGlobal.filter(r => !r.eliminado && puedeVerRepartidor(r));
    const badgeRep = document.getElementById('badge-repartidores');
    if (badgeRep) badgeRep.innerText = visibles.length;

    window.renderRepartidores();
    window.renderHistorial();
});

// --- RETIROS ---
onValue(ref(db, 'moulin/retiros'), (snapshot) => {
    const data = snapshot.val();
    window.retirosGlobal = data
        ? Object.entries(data).map(([id, val]) => ({ ...val, firebaseID: id })).reverse()
        : [];

    const numsRetiro = window.retirosGlobal
        .map(r => {
            if (!r.num_retiro) return 0;
            const partes = r.num_retiro.split('-');
            return partes.length >= 3 ? parseInt(partes[2]) || 0 : 0;
        })
        .filter(n => !isNaN(n));
    proximoRetiro = numsRetiro.length > 0 ? Math.max(...numsRetiro) + 1 : 1;

    const pendientesVisibles = window.retirosGlobal.filter(r =>
        r.estado === 'pendiente' && puedeVerRetiro(r)
    );
    const badge = document.getElementById('badge-retiros');
    if (badge) {
        badge.innerText = pendientesVisibles.length;
        badge.style.display = pendientesVisibles.length > 0 ? "inline-block" : "none";
    }

    window.renderRetiros();
});

// --- PAGOS CTA CTE ---
onValue(ref(db, 'moulin/ctacte_pagos'), (snapshot) => {
    const data = snapshot.val();
    window.pagosCtaCteGlobal = data
        ? Object.entries(data).map(([id, val]) => ({ ...val, firebaseID: id }))
        : [];
    window.renderTablaClientes();
});

function puedeVerRetiro(r) {
    if (ES_ADMIN) return true;
    const localidad = (r.localidad || '').toUpperCase();
    const pedidoPor = (r.pedido_por || '').toUpperCase();
    const sucursal = (r.sucursal || '').toUpperCase();
    return localidad === NOMBRE_SUCURSAL || pedidoPor === NOMBRE_SUCURSAL || sucursal === NOMBRE_SUCURSAL;
}

function puedeVerRepartidor(r) {
    if (ES_ADMIN) return true;
    return (r.sucursal || 'RECON').toUpperCase() === NOMBRE_SUCURSAL;
}

// ============================================
// AUTOCOMPLETADO DE CLIENTES Y RETIROS (NO INVASIVO)
// ============================================
window.completarCliente = (tipo) => {
    const inputElem = document.getElementById(`${tipo}_n`);
    if (!inputElem) return;

    const valorBuscado = inputElem.value.trim().toLowerCase();

    if (!valorBuscado) {
        const dirEl = document.getElementById(`${tipo}_d`);
        const telEl = document.getElementById(`${tipo}_t`);
        const cbuEl = document.getElementById(`${tipo}_cbu`);
        if (dirEl) dirEl.value = '';
        if (telEl) telEl.value = '';
        if (cbuEl) cbuEl.value = '';
        return;
    }

    const cliente = (window.clientesGlobal || []).find(c => (c.nombre || '').trim().toLowerCase() === valorBuscado);

    if (cliente) {
        const dirEl = document.getElementById(`${tipo}_d`);
        const telEl = document.getElementById(`${tipo}_t`);
        const cbuEl = document.getElementById(`${tipo}_cbu`);
        if (dirEl) dirEl.value = cliente.direccion || '';
        if (telEl) telEl.value = cliente.telefono || '';
        if (cbuEl) cbuEl.value = cliente.cbu || '';

        const selectLoc = document.getElementById(`select_${tipo}_l`);
        const locVal = cliente.localidad || '';
        if (selectLoc && locVal) {
            let encontrada = false;
            for (let opt of selectLoc.options) {
                if (opt.value.toUpperCase() === locVal.toUpperCase()) {
                    selectLoc.value = opt.value;
                    encontrada = true;
                    break;
                }
            }
            if (!encontrada) {
                selectLoc.value = 'OTRA';
                window.gestionarOtraLocalidad(tipo);
                const inputOtra = document.getElementById(`${tipo}_l_otra`);
                if (inputOtra) inputOtra.value = locVal;
            } else {
                window.gestionarOtraLocalidad(tipo);
            }
        }
    }
};

window.completarClienteRetiro = () => {
    const inputElem = document.getElementById('ret_cliente');
    if (!inputElem) return;

    const valorBuscado = inputElem.value.trim().toLowerCase();

    if (!valorBuscado) {
        const dirEl = document.getElementById('ret_direccion');
        const telEl = document.getElementById('ret_telefono');
        if (dirEl) dirEl.value = '';
        if (telEl) telEl.value = '';
        return;
    }

    const cliente = (window.clientesGlobal || []).find(c => (c.nombre || '').trim().toLowerCase() === valorBuscado);

    if (cliente) {
        const dirEl = document.getElementById('ret_direccion');
        const telEl = document.getElementById('ret_telefono');
        if (dirEl) dirEl.value = cliente.direccion || '';
        if (telEl) telEl.value = cliente.telefono || '';

        const selectLoc = document.getElementById('select_ret_localidad');
        const locVal = cliente.localidad || '';
        if (selectLoc && locVal) {
            let encontrada = false;
            for (let opt of selectLoc.options) {
                if (opt.value.toUpperCase() === locVal.toUpperCase()) {
                    selectLoc.value = opt.value;
                    encontrada = true;
                    break;
                }
            }
            if (!encontrada) {
                selectLoc.value = 'OTRA';
                window.gestionarOtraLocalidad('ret');
                const inputOtra = document.getElementById('ret_localidad_otra');
                if (inputOtra) inputOtra.value = locVal;
            } else {
                window.gestionarOtraLocalidad('ret');
            }
        }
    }
};

// ============================================
// GESTIÓN DE LOCALIDADES
// ============================================
window.gestionarOtraLocalidad = (tipo) => {
    let selectId, inputOtraId, inputHiddenId;

    if (tipo === 'r') {
        selectId = 'select_r_l';
        inputOtraId = 'r_l_otra';
        inputHiddenId = 'r_l';
    } else if (tipo === 'd') {
        selectId = 'select_d_l';
        inputOtraId = 'd_l_otra';
        inputHiddenId = 'd_l';
    } else if (tipo === 'ret') {
        selectId = 'select_ret_localidad';
        inputOtraId = 'ret_localidad_otra';
        inputHiddenId = 'ret_localidad';
    }

    const select = document.getElementById(selectId);
    const inputOtra = document.getElementById(inputOtraId);
    const inputHidden = document.getElementById(inputHiddenId);

    if (!select || !inputOtra || !inputHidden) return;

    if (select.value === 'OTRA') {
        inputOtra.style.display = 'block';
        inputHidden.value = inputOtra.value;
    } else {
        inputOtra.style.display = 'none';
        inputOtra.value = '';
        inputHidden.value = select.value;
    }
};

// ============================================
// FILTRADO DE LOCALIDADES
// ============================================
window.actualizarFiltroLocalidades = function () {
    const localidades = new Set();
    window.historialGlobal.forEach(g => {
        if (g.d_l) localidades.add(g.d_l.trim().toUpperCase());
        if (g.r_l) localidades.add(g.r_l.trim().toUpperCase());
    });
    const select = document.getElementById('f_localidad');
    if (!select) return;
    const valorActual = select.value;
    const sorted = Array.from(localidades).sort();
    select.innerHTML = '<option value="TODAS">-- Todas las localidades --</option>' +
        sorted.map(l => `<option value="${l}">${l}</option>`).join('');
    if (sorted.includes(valorActual)) select.value = valorActual;
};

// ============================================
// TABLA DE ÍTEMS (BULTOS, PRECIOS Y TOTALES)
// ============================================
window.agregarFila = function () {
    const cuerpoItems = document.getElementById('cuerpoItems');
    if (!cuerpoItems) return;
    const tr = document.createElement('tr');
    tr.innerHTML = `
        <td><input type="number" class="i-cant" value="1" min="1" oninput="calcularTotales()"></td>
        <td><select class="i-tipo" onchange="actualizarPrecioXDefecto(this)">
            <option>Bulto</option><option>Pallet</option><option>Sobre</option><option>Caja</option>
        </select></td>
        <td><input type="text" class="i-det" placeholder="Detalle"></td>
        <td><input type="number" class="i-unit" value="20000" min="0" oninput="calcularTotales()"></td>
        <td><input type="number" class="i-decl" value="0" min="0" oninput="calcularTotales()"></td>
        <td><button type="button" onclick="this.parentElement.parentElement.remove(); calcularTotales();" style="background:#e53e3e; color:white; border:none; padding:4px 8px; border-radius:4px; cursor:pointer;">✕</button></td>`;
    cuerpoItems.appendChild(tr);
    window.calcularTotales();
};

window.actualizarPrecioXDefecto = (inputTipo) => {
    inputTipo.closest('tr').querySelector('.i-unit').value = PRECIOS_BASE[inputTipo.value] || 0;
    window.calcularTotales();
};

window.calcularTotales = function () {
    let flete = 0, vdecl = 0, cant_t = 0;
    document.querySelectorAll('#cuerpoItems tr').forEach(r => {
        const c = parseFloat(r.querySelector('.i-cant')?.value) || 0;
        flete += c * (parseFloat(r.querySelector('.i-unit')?.value) || 0);
        vdecl += parseFloat(r.querySelector('.i-decl')?.value) || 0;
        cant_t += c;
    });
    const pSeg = parseFloat(document.getElementById('p_seg')?.value || 0.8);
    const seg = vdecl * (pSeg / 100);
    const total = flete + seg;
    const txt = document.getElementById('total_txt');
    if (txt) {
        txt.innerHTML = `<small style="font-size:12px; color:#555;">Bultos: ${cant_t} | Flete: $${flete.toLocaleString('es-AR')} | Seg: $${seg.toFixed(2)}</small><br>TOTAL: $ ${total.toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;
    }
    return { flete, seg, total, v_decl: vdecl, cant_t };
};

document.addEventListener("DOMContentLoaded", () => {
    const cuerpoItems = document.getElementById('cuerpoItems');
    if (cuerpoItems && cuerpoItems.children.length === 0) {
        window.agregarFila();
    }

    const infoSuc = document.getElementById('info-sucursal-rep');
    if (infoSuc) infoSuc.innerText = NOMBRE_SUCURSAL;

    const selSucRep = document.getElementById('rep_sucursal');
    if (selSucRep) selSucRep.value = PREFIJO;

    ['r', 'd'].forEach(tipo => {
        const inputNombre = document.getElementById(`${tipo}_n`);
        if (inputNombre) {
            inputNombre.addEventListener('change', () => window.completarCliente(tipo));
            inputNombre.addEventListener('blur', () => window.completarCliente(tipo));
        }
    });
});

// ============================================
// LIMPIAR FORMULARIO DE GUÍA
// ============================================
window.limpiarFormulario = function () {
    ['r_n', 'r_t', 'r_d', 'r_l', 'r_cbu', 'd_n', 'd_t', 'd_d', 'd_l', 'd_cbu', 'cr_monto'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });

    ['select_r_l', 'select_d_l'].forEach(id => {
        const sel = document.getElementById(id);
        if (sel) sel.selectedIndex = 0;
    });

    ['r_l_otra', 'd_l_otra'].forEach(id => {
        const otra = document.getElementById(id);
        if (otra) otra.style.display = 'none';
    });

    const cuerpoItems = document.getElementById('cuerpoItems');
    if (cuerpoItems) cuerpoItems.innerHTML = '';

    window.cancelarRetiroAsociado();
    window.agregarFila();
};

/// ============================================
// EMISIÓN DE GUÍA
// ============================================
const btnEmitir = document.getElementById('btn-emitir');
if (btnEmitir) {
    btnEmitir.onclick = async () => {
        const r_n = document.getElementById('r_n').value.trim();
        const d_n = document.getElementById('d_n').value.trim();
        if (!r_n || !d_n) return alert("⚠️ Faltan datos de clientes.");

        const r_l_select = document.getElementById('select_r_l').value;
        const r_l_final = r_l_select === 'OTRA' ? document.getElementById('r_l_otra').value.trim() : r_l_select;

        const d_l_select = document.getElementById('select_d_l').value;
        const d_l_final = d_l_select === 'OTRA' ? document.getElementById('d_l_otra').value.trim() : d_l_select;

        if (!r_l_select) return alert("⚠️ Seleccioná la localidad del remitente.");
        if (!d_l_select) return alert("⚠️ Seleccioná la localidad del destinatario.");
        if (r_l_select === 'OTRA' && !r_l_final) return alert("⚠️ Ingresá la localidad del remitente en el campo 'OTRA'.");
        if (d_l_select === 'OTRA' && !d_l_final) return alert("⚠️ Ingresá la localidad del destinatario en el campo 'OTRA'.");

        const tot = window.calcularTotales();
        if (tot.cant_t === 0) return alert("⚠️ Debes agregar al menos un bulto.");

        const idU = Date.now();
        const nroGuia = `${PREFIJO}-${String(proximoNumero).padStart(5, '0')}`;
        const retiroOrigen = window.retiroAsociadoActual
            ? (window.retirosGlobal || []).find(r => r.num_retiro === window.retiroAsociadoActual)
            : null;
        const retiradoPorFinal = window.retiroRepartidorActual || retiroOrigen?.realizadoPor || retiroOrigen?.asignado_a || '';

        const guia = {
            num: nroGuia,
            fecha: new Date().toLocaleDateString('es-AR'),
            timestamp: Date.now(),
            r_n, r_d: document.getElementById('r_d').value, r_l: r_l_final,
            r_t: document.getElementById('r_t').value, r_cbu: document.getElementById('r_cbu').value,
            d_n, d_d: document.getElementById('d_d').value, d_l: d_l_final,
            d_t: document.getElementById('d_t').value, d_cbu: document.getElementById('d_cbu').value,
            flete: tot.flete.toFixed(2), seg: tot.seg.toFixed(2), total: tot.total.toFixed(2),
            v_decl: tot.v_decl.toFixed(2), cant_t: tot.cant_t,
            pago_en: document.getElementById('pago_en').value,
            condicion: document.getElementById('condicion').value,
            cr_activo: document.getElementById('cr_activo').value,
            cr_monto: document.getElementById('cr_monto').value || "0",
            p_seg_aplicado: document.getElementById('p_seg').value,
            estado: 'recibido',
            emisor: NOMBRE_OP,
            retirado_por: retiradoPorFinal,
            entregado_por: '',
            planillado: false,
            retiro_asociado: window.retiroAsociadoActual || '',
            items: Array.from(document.querySelectorAll('#cuerpoItems tr')).map(tr => ({
                c: tr.querySelector('.i-cant').value,
                t: tr.querySelector('.i-tipo').value,
                d: tr.querySelector('.i-det').value,
                u: tr.querySelector('.i-unit').value,
                vd: tr.querySelector('.i-decl').value
            }))
        };

        try {
            await set(ref(db, `moulin/guias/${idU}`), guia);

            const guardarClienteForzado = async (nombre, dir, loc, tel, cbu) => {
                if (!nombre || !nombre.trim()) return;
                const key = nombre.trim().toUpperCase().replace(/[.#$/[\]]/g, "_");
                const existente = window.clientesGlobal.find(c => c.key === key);
                await set(ref(db, `moulin/clientes/${key}`), {
                    nombre: nombre.trim().toUpperCase(),
                    direccion: dir || '',
                    localidad: loc || '',
                    telefono: tel || '',
                    cbu: cbu || '',
                    ultimoCierre: existente?.ultimoCierre || '-',
                    saldoAnterior: existente?.saldoAnterior || 0,
                    ultimaActualizacion: Date.now()
                });
            };

            await guardarClienteForzado(r_n, document.getElementById('r_d').value, r_l_final, document.getElementById('r_t').value, document.getElementById('r_cbu').value);
            await guardarClienteForzado(d_n, document.getElementById('d_d').value, d_l_final, document.getElementById('d_t').value, document.getElementById('d_cbu').value);

            if (retiroOrigen) {
                const yaEstabaRealizado = retiroOrigen.estado === 'realizado';
                await update(ref(db, `moulin/retiros/${retiroOrigen.firebaseID}`), {
                    estado: 'realizado',
                    realizadoPor: retiroOrigen.realizadoPor || retiradoPorFinal || NOMBRE_OP,
                    fechaRealizado: yaEstabaRealizado && retiroOrigen.fechaRealizado
                        ? retiroOrigen.fechaRealizado
                        : new Date().toLocaleDateString('es-AR'),
                    guiaAsociada: nroGuia
                });
            }

            window.retiroAsociadoActual = null;
            window.retiroRepartidorActual = '';
            const aviso = document.getElementById('aviso-retiro');
            if (aviso) aviso.style.display = 'none';

            imprimir(guia);
            window.limpiarFormulario();
            proximoNumero++;
        } catch (e) {
            console.error("❌ ERROR CRÍTICO AL GUARDAR:", e);
            alert("❌ Error al guardar: " + e.message);
        }
    };
}

// ============================================
// CIERRE DE PLANILLA CON CARTEL DE SEGURIDAD
// ============================================
window.confirmarCierrePlanilla = () => {
    const pendientes = window.historialGlobal.filter(g => !g.planillado);

    if (pendientes.length === 0) {
        return alert("⚠️ No hay guías pendientes de planillado para cerrar en este momento.");
    }

    const confirmacion = confirm(
        `🛡️ ATENCIÓN: Estás a punto de generar el Cierre de Planilla.\n\n` +
        `Se procesarán ${pendientes.length} guías pendientes y se asignará su número de lote.\n\n` +
        `¿Estás seguro de que deseas continuar?`
    );

    if (!confirmacion) return;
    window.generarCierrePlanilla();
};

window.generarCierrePlanilla = async () => {
    const pendientes = window.historialGlobal.filter(g => !g.planillado);
    if (pendientes.length === 0) return;

    const idPlanilla = Date.now();
    const numeroPlanilla = `PLA-${String(window.planillasGlobal.length + 1).padStart(4, '0')}`;

    const datosPlanilla = {
        id: numeroPlanilla,
        fecha: new Date().toLocaleDateString('es-AR'),
        timestamp: Date.now(),
        operador: NOMBRE_OP,
        sucursal: NOMBRE_SUCURSAL,
        totalGuias: pendientes.length,
        guias: pendientes.map(g => g.num)
    };

    try {
        await set(ref(db, `moulin/planillas/${idPlanilla}`), datosPlanilla);

        for (let g of pendientes) {
            await update(ref(db, `moulin/guias/${g.firebaseID}`), { planillado: true, lote_planilla: numeroPlanilla });
        }

        alert(`✅ ¡Planilla ${numeroPlanilla} generada con éxito!`);
        window.imprimirPlanillaLote(datosPlanilla, pendientes);
    } catch (e) {
        console.error("Error al generar cierre de planilla:", e);
        alert("❌ Error al generar la planilla.");
    }
};

window.imprimirPlanillaLote = (planilla, guiasLote) => {
    const filasHTML = guiasLote.map(g => `
        <tr>
            <td><b>${g.num || ''}</b></td>
            <td>${g.fecha || ''}</td>
            <td>${g.r_l || '-'} > ${g.d_l || '-'}</td>
            <td>${g.r_n || ''} > ${g.d_n || ''}</td>
            <td>$${Number(g.total || 0).toLocaleString('es-AR')}</td>
        </tr>
    `).join('');

    const vPrint = window.open('', '_blank', 'width=1000,height=700');
    if (!vPrint) {
        alert("⚠️ El navegador bloqueó la ventana emergente de impresión. Habilitá los pop-ups para este sitio.");
        return;
    }

    vPrint.document.write(`
        <html>
        <head>
            <title>Planilla Oficial ${planilla.id}</title>
            <style>
                @page { size: A4 landscape; margin: 8mm; }
                body { font-family: Arial, sans-serif; font-size: 10px; color: #333; margin: 0; padding: 0; }
                h2 { text-align: center; margin: 0 0 3px 0; color: #1a4a7a; font-size: 13px; }
                p { text-align: center; margin: 0 0 6px 0; font-size: 10px; color: #666; }
                table { width: 100%; border-collapse: collapse; table-layout: fixed; }
                th, td { padding: 4px 6px; border: 1px solid #aaa; font-size: 10px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
                th { background: #1a4a7a; color: white; }
            </style>
        </head>
        <body>
            <h2>TRANSPORTE MOULIN - LOTE DE PLANILLA: ${planilla.id}</h2>
            <p>Emisión: ${planilla.fecha} | Operador: ${planilla.operador} | Total Guías: ${planilla.totalGuias}</p>
            <table>
                <thead>
                    <tr>
                        <th style="width: 15%;">Guía</th>
                        <th style="width: 12%;">Fecha</th>
                        <th style="width: 25%;">Localidad (Origen > Destino)</th>
                        <th style="width: 38%;">Cliente (Remitente > Destinatario)</th>
                        <th style="width: 10%;">Total</th>
                    </tr>
                </thead>
                <tbody>${filasHTML}</tbody>
            </table>
            <script>
                window.onload = function() {
                    window.print();
                    window.close();
                }
            </script>
        </body>
        </html>
    `);
    vPrint.document.close();
};

// ============================================
// IMPRESIÓN DE GUÍA INDIVIDUAL
// ============================================
window.reimprimir = function (numGuia) {
    const g = window.historialGlobal.find(item => item.num === numGuia);
    if (!g) return alert("⚠️ Guía no encontrada.");
    imprimir(g);
};

function imprimir(g) {
    const itemsH = (g.items || []).map(i => `
        <tr><td align="center">${i.c}</td><td>${i.t}</td><td>${i.d || ''}</td>
        <td align="right">$${i.u}</td><td align="right">$${i.vd}</td></tr>`).join('');

    let html = "";
    const logoPath = "logo.png";
    const fallbackLogo = "https://raw.githubusercontent.com/fcanteros77/fcanteros77.github.io/main/logo.png";
    const lineaRetiro = g.retiro_asociado ? `<div style="background:#fff3cd; padding:4px 8px; text-align:center; font-size:12px; border:1px solid #ccc;">🚚 Retiro asociado: <b>${g.retiro_asociado}</b></div>` : '';

    ['ORIGINAL TRANSPORTE', 'DUPLICADO CLIENTE'].forEach((tit) => {
        html += `
            <div class="cupon">
                <div class="header-print">
                    <img src="${logoPath}" class="logo-print" onerror="this.src='${fallbackLogo}'">
                    <b style="font-size:18px; margin-left:10px;">TRANSPORTE MOULIN</b>
                    <div style="margin-left:auto; text-align:right;">
                        <small>${tit}</small><br>
                        <b style="font-size:22px; color:red;">${g.num}</b><br>
                        <b>${g.fecha}</b>
                    </div>
                </div>
                ${lineaRetiro}
                <div style="display:grid; grid-template-columns:1fr 1fr; border:1px solid #000; margin:8px 0; padding:8px; line-height:1.4;">
                    <div style="border-right:1px solid #000; padding-right:8px;">
                        <b style="font-size:14px;">REMITENTE:</b> ${g.r_n}<br>
                        Dir: ${g.r_d}<br>Tel: ${g.r_t} | CBU: ${g.r_cbu}<br>
                        Loc: <span class="resaltado">${g.r_l}</span>
                    </div>
                    <div style="padding-left:8px;">
                        <b style="font-size:14px;">DESTINATARIO:</b> ${g.d_n}<br>
                        Dir: ${g.d_d}<br>Tel: ${g.d_t} | CBU: ${g.d_cbu}<br>
                        Loc: <span class="resaltado">${g.d_l}</span>
                    </div>
                </div>
                <table class="tabla-items-print">
                    <thead><tr style="background:#eee;"><th>Cant</th><th>Tipo</th><th>Detalle</th><th>Unit</th><th>V.Decl</th></tr></thead>
                    <tbody>${itemsH}</tbody>
                </table>
                <div style="display:flex; justify-content:space-between; margin-top:8px; font-weight:bold; font-size:14px;">
                    <div>BULTOS: ${g.cant_t} | ${g.condicion} | <span class="resaltado">${g.pago_en}</span></div>
                   <div style="text-align:right;">Flete: $${g.flete} | V.Dec: $${g.v_decl} | Seg: $${g.seg} | <span style="font-size:18px;">TOTAL: $${g.total}</span></div>
                </div>
                <div style="margin-top:auto; text-align:right;">
                    <div style="border-top:1px solid #000; width:200px; text-align:center; margin-left:auto; font-size:11px;">Firma y Aclaración Receptor</div>
                </div>
            </div>`;
    });

    html += `
        <div class="etiqueta">
            <div style="width:33%; line-height:1.1;">
                <small>DESTINO:</small><br><b style="font-size:15px;">${g.d_n}</b><br>
                <span style="font-size:12px;">${g.d_d}</span><br><b class="resaltado" style="font-size:15px;">${g.d_l}</b>
            </div>
            <div style="width:33%; display:flex; flex-direction:column; align-items:center;">
                <div id="qr_etiqueta" style="width:70px; height:70px;"></div>
                <b style="font-size:14px; margin-top:3px;">${g.num}</b>
                ${g.retiro_asociado ? `<small>${g.retiro_asociado}</small>` : ''}
            </div>
            <div style="width:33%; text-align:right; line-height:1.1;">
                <small>ORIGEN:</small><br><b style="font-size:13px;">${g.r_n}</b><br>
                <b class="resaltado">${g.r_l}</b><br>
                <div class="bultos-box">BULTOS: ${g.cant_t}</div>
            </div>
        </div>`;

    const secImp = document.getElementById('seccion-impresion');
    if (secImp) {
        secImp.innerHTML = html;
        setTimeout(() => {
            const qrEl = document.getElementById("qr_etiqueta");
            if (qrEl && typeof QRCode !== 'undefined') new QRCode(qrEl, { text: g.num, width: 70, height: 70 });
            window.print();
        }, 300);
    }
}

// ============================================
// HISTORIAL DE GUÍAS Y ACTUALIZACIONES EN NUBE
// ============================================
window.cambiarFiltroEstado = (est, btn) => {
    window.filtroEstadoActual = est;
    document.querySelectorAll('.btn-f').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    window.renderHistorial();
};

window.asignarRepartidor = async (firebaseID, repartidor) => {
    try {
        await update(ref(db, `moulin/guias/${firebaseID}`), {
            asignado_a: repartidor,
            entregado_por: repartidor
        });
    } catch (e) {
        console.error("Error al asignar repartidor:", e);
    }
};

window.actualizarEstadoNube = async (firebaseID, nuevoEstado) => {
    try {
        const guiaActual = (window.historialGlobal || []).find(item => item.firebaseID === firebaseID);
        const payload = { estado: nuevoEstado };

        if (nuevoEstado === 'entregado') {
            const responsable = guiaActual?.entregado_por || guiaActual?.asignado_a || '';
            if (responsable) {
                payload.entregado_por = responsable;
                payload.asignado_a = guiaActual?.asignado_a || responsable;
            }
        }

        await update(ref(db, `moulin/guias/${firebaseID}`), payload);
    } catch (e) {
        console.error("Error al actualizar estado:", e);
    }
};

window.renderHistorial = () => {
    const busq = (document.getElementById('busq')?.value || '').toLowerCase();
    const fDesde = document.getElementById('f_desde')?.value || '';
    const fHasta = document.getElementById('f_hasta')?.value || '';
    const locElegida = (document.getElementById('f_localidad')?.value || "TODAS").toUpperCase();
    const tipoFiltro = document.getElementById('select-tipo-filtro')?.value || 'todo';

    const filtrados = window.historialGlobal.filter(g => {
        const sucPermitida = ES_ADMIN || (PREFIJO === "RECON" ? (g.num?.startsWith("RECON") || g.num?.startsWith("REC")) : g.num?.startsWith(PREFIJO));
        const est = (window.filtroEstadoActual === 'todos' || g.estado === window.filtroEstadoActual);

        let cumpleLocalidad = true;
        if (locElegida !== "TODAS") {
            const esDestino = g.d_l && g.d_l.toUpperCase().includes(locElegida);
            const esOrigen = g.r_l && g.r_l.toUpperCase().includes(locElegida);

            if (tipoFiltro === 'destino') cumpleLocalidad = esDestino;
            else if (tipoFiltro === 'origen') cumpleLocalidad = esOrigen;
            else cumpleLocalidad = esDestino || esOrigen;
        }

        let fec = true;
        if (fDesde || fHasta) {
            const p = (g.fecha || '').split('/');
            if (p.length === 3) {
                const fGuia = `${p[2]}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
                if (fDesde && fGuia < fDesde) fec = false;
                if (fHasta && fGuia > fHasta) fec = false;
            }
        }
        const b = (g.num || '').toLowerCase().includes(busq) || (g.r_n || '').toLowerCase().includes(busq) || (g.d_n || '').toLowerCase().includes(busq) || (g.retiro_asociado || '').toLowerCase().includes(busq);

        return sucPermitida && est && cumpleLocalidad && fec && b;
    });

    window.datosParaExcel = filtrados;

    const listaHistorialElem = document.getElementById('listaHistorial');
    if (listaHistorialElem) {
        listaHistorialElem.innerHTML = filtrados.slice(0, 50).map(g => {
            const repActual = g.entregado_por || g.asignado_a || '';
            return `
        <tr>
            <td><b>${g.num || ''}</b> ${g.lote_planilla ? `<br><small style="color:#666; font-weight:bold;">[${g.lote_planilla}]</small>` : '<br><small style="color:red;">[Pendiente Cierre]</small>'}</td>
            <td><small>${g.retiro_asociado || '-'}</small></td>
            <td>${g.fecha || ''}</td>
            <td>${g.r_n || ''} > ${g.d_n || ''}</td>
            <td>$${Number(g.total || 0).toLocaleString('es-AR')}</td>
            <td>
                <select onchange="asignarRepartidor('${g.firebaseID}', this.value)" style="font-size:11px; padding:4px; border-radius:4px; border:1px solid #6b46c1;">
                    <option value="">-- Sin asignar --</option>
                    ${window.repartidoresGlobal.filter(r => r.activo !== false && !r.eliminado).map(r => `<option value="${r.nombre}" ${repActual === r.nombre ? 'selected' : ''}>${r.nombre}</option>`).join('')}
                </select>
            </td>
            <td>
                <select onchange="actualizarEstadoNube('${g.firebaseID}', this.value)" style="font-size:11px; background:${g.estado === 'entregado' ? '#d4edda' : g.estado === 'en_reparto' ? '#e9d8fd' : 'white'}">
                    <option value="recibido" ${g.estado === 'recibido' ? 'selected' : ''}>Recibido</option>
                    <option value="deposito" ${g.estado === 'deposito' ? 'selected' : ''}>Depósito</option>
                    <option value="en_reparto" ${g.estado === 'en_reparto' ? 'selected' : ''}>En Reparto</option>
                    <option value="entregado" ${g.estado === 'entregado' ? 'selected' : ''}>Entregado</option>
                </select>
            </td>
            <td><button type="button" onclick="reimprimir('${g.num}')" title="Reimprimir">🖨️</button></td>
        </tr>`;
        }).join('');
    }
};

// ============================================
// TAB 2: GESTIÓN DE RETIROS
// ============================================
window.toggleFormRetiro = () => {
    const cont = document.getElementById('form-retiro-container');
    if (!cont) return;
    const abrir = (cont.style.display === 'none' || !cont.style.display);
    cont.style.display = abrir ? 'block' : 'none';

    if (abrir) {
        const selRep = document.getElementById('ret_repartidor');
        if (selRep) {
            const activos = window.repartidoresGlobal.filter(r => r.activo !== false && !r.eliminado);
            selRep.innerHTML = '<option value="">-- Sin asignar --</option>' +
                activos.map(r => `<option value="${r.nombre}">${r.nombre}</option>`).join('');
        }
    }
};

window.guardarRetiro = async () => {
    const cliente = (document.getElementById('ret_cliente')?.value || '').trim();
    const selLoc = document.getElementById('select_ret_localidad')?.value || '';
    const localidad = selLoc === 'OTRA'
        ? (document.getElementById('ret_localidad_otra')?.value || '').trim()
        : selLoc;

    if (!cliente) return alert("⚠️ Ingresá el nombre del local o persona.");
    if (!localidad) return alert("⚠️ Seleccioná o escribí la localidad del retiro.");

    const numRetiro = `RET-${NOMBRE_SUCURSAL}-${String(proximoRetiro).padStart(4, '0')}`;
    const idRet = Date.now();

    const retiro = {
        num_retiro: numRetiro,
        cliente: cliente.toUpperCase(),
        direccion: (document.getElementById('ret_direccion')?.value || '').trim(),
        telefono: (document.getElementById('ret_telefono')?.value || '').trim(),
        localidad,
        pedido_por: (document.getElementById('ret_pedido_por')?.value || NOMBRE_SUCURSAL).trim().toUpperCase(),
        sucursal: NOMBRE_SUCURSAL,
        bultos: parseInt(document.getElementById('ret_bultos')?.value || 1) || 1,
        asignado_a: (document.getElementById('ret_repartidor')?.value || '').trim(),
        observaciones: (document.getElementById('ret_observaciones')?.value || '').trim(),
        estado: 'pendiente',
        fecha: new Date().toLocaleDateString('es-AR'),
        creadoPor: NOMBRE_OP
    };

    try {
        await set(ref(db, `moulin/retiros/${idRet}`), retiro);
        ['ret_cliente', 'ret_direccion', 'ret_telefono', 'ret_localidad_otra', 'ret_pedido_por', 'ret_observaciones'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        const sel = document.getElementById('select_ret_localidad');
        if (sel) sel.selectedIndex = 0;
        const otra = document.getElementById('ret_localidad_otra');
        if (otra) otra.style.display = 'none';
        const bul = document.getElementById('ret_bultos');
        if (bul) bul.value = 1;
        const selRep = document.getElementById('ret_repartidor');
        if (selRep) selRep.value = '';

        window.toggleFormRetiro();
        alert(`✅ Retiro ${numRetiro} guardado.`);
    } catch (e) {
        console.error("Error al guardar retiro:", e);
        alert("❌ Error al guardar retiro.");
    }
};

window.generarGuiaDesdeRetiro = (numRetiro) => {
    const r = (window.retirosGlobal || []).find(item => item.num_retiro === numRetiro);
    if (!r) return;

    document.querySelectorAll('.nav-tabs button, .tab-content').forEach(el => el.classList.remove('active'));
    document.getElementById('btn-guia')?.classList.add('active');
    document.getElementById('tab-guia')?.classList.add('active');

    window.retiroAsociadoActual = r.num_retiro;
    window.retiroRepartidorActual = r.realizadoPor || r.asignado_a || '';

    const aviso = document.getElementById('aviso-retiro');
    const avisoNum = document.getElementById('retiro-asociado-num');
    if (aviso && avisoNum) {
        avisoNum.innerText = r.num_retiro;
        aviso.style.display = 'block';
    }

    const rn = document.getElementById('r_n');
    const rd = document.getElementById('r_d');
    const rt = document.getElementById('r_t');
    if (rn) rn.value = r.cliente || '';
    if (rd) rd.value = r.direccion || '';
    if (rt) rt.value = r.telefono || '';

    const selLoc = document.getElementById('select_r_l');
    if (selLoc && r.localidad) {
        let found = false;
        for (let opt of selLoc.options) {
            if (opt.value.toUpperCase() === r.localidad.toUpperCase()) {
                selLoc.value = opt.value;
                found = true;
                break;
            }
        }
        if (!found) {
            selLoc.value = 'OTRA';
            window.gestionarOtraLocalidad('r');
            const otra = document.getElementById('r_l_otra');
            if (otra) otra.value = r.localidad;
        } else {
            window.gestionarOtraLocalidad('r');
        }
    }
};

window.cancelarRetiroAsociado = () => {
    window.retiroAsociadoActual = null;
    window.retiroRepartidorActual = '';
    const aviso = document.getElementById('aviso-retiro');
    if (aviso) aviso.style.display = 'none';
};

window.marcarRetiroRealizado = async (firebaseID) => {
    const r = window.retirosGlobal.find(item => item.firebaseID === firebaseID);
    const bultosIniciales = r ? (r.bultos || 1) : 1;

    const entrada = prompt(`Confirmar retiro ${r?.num_retiro || ''}.\nCantidad real de bultos retirados:`, bultosIniciales);
    if (entrada === null) return;

    const bultosReales = parseInt(entrada, 10);
    if (!bultosReales || bultosReales < 1) {
        return alert("⚠️ Ingresá una cantidad válida de bultos (mayor a 0).");
    }

    try {
        await update(ref(db, `moulin/retiros/${firebaseID}`), {
            estado: 'realizado',
            bultos_pedidos: bultosIniciales,
            bultos: bultosReales,
            bultos_retirados: bultosReales,
            realizadoPor: NOMBRE_OP,
            fechaRealizado: new Date().toLocaleDateString('es-AR')
        });
    } catch (e) {
        console.error("Error al marcar retiro:", e);
        alert("❌ No se pudo confirmar el retiro.");
    }
};

window.cancelarRetiro = async (firebaseID) => {
    const r = window.retirosGlobal.find(item => item.firebaseID === firebaseID);
    const motivo = prompt(`Motivo de cancelación del retiro ${r?.num_retiro || ''} (ej: Cerrado, Dirección incorrecta, Cliente suspendió):`);
    if (motivo === null) return;

    const motivoLimpio = motivo.trim() || 'Cancelado desde oficina';

    try {
        await update(ref(db, `moulin/retiros/${firebaseID}`), {
            estado: 'cancelado',
            motivoCancelacion: motivoLimpio,
            canceladoPor: NOMBRE_OP,
            fechaCancelado: new Date().toLocaleDateString('es-AR')
        });
    } catch (e) {
        console.error("Error al cancelar retiro:", e);
        alert("❌ No se pudo cancelar el retiro.");
    }
};

window.asignarRepartidorRetiro = async (firebaseID, repartidor) => {
    try {
        await update(ref(db, `moulin/retiros/${firebaseID}`), { asignado_a: repartidor });
    } catch (e) {
        console.error("Error al asignar repartidor:", e);
    }
};

window.renderRetiros = () => {
    const cont = document.getElementById('listaRetiros');
    if (!cont) return;

    const estFiltro = document.getElementById('filtro_ret_estado')?.value || 'pendiente';
    const busq = (document.getElementById('busq_retiro')?.value || '').toLowerCase();

    const lista = window.retirosGlobal.filter(r => {
        if (!puedeVerRetiro(r)) return false;
        if (estFiltro !== 'todos' && r.estado !== estFiltro) return false;
        if (busq) {
            const texto = `${r.num_retiro || ''} ${r.cliente || ''} ${r.localidad || ''} ${r.pedido_por || ''} ${r.asignado_a || ''}`.toLowerCase();
            if (!texto.includes(busq)) return false;
        }
        return true;
    });

    const spanCont = document.getElementById('contador-retiros');
    if (spanCont) spanCont.innerText = `Mostrando ${lista.length} retiro(s)`;

    if (lista.length === 0) {
        cont.innerHTML = `<p style="color:#666; padding:15px;">No hay retiros para mostrar con este filtro.</p>`;
        return;
    }

   cont.innerHTML = `<table class="tabla-items">
        <thead><tr style="background:#eee;"><th>N° Retiro</th><th>Fecha</th><th>Cliente / Dir</th><th>Localidad</th><th>Pedido por</th><th>Bultos</th><th>Repartidor</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${lista.map(r => {
            const tieneGuia = Boolean(r.guiaAsociada);
            const puedePasarAGuia = !tieneGuia && (r.estado === 'pendiente' || r.estado === 'realizado');

            return `
            <tr>
                <td><b>${r.num_retiro || ''}</b></td>
                <td>${r.fecha || ''}</td>
                <td><b>${r.cliente || ''}</b><br><small>${r.direccion || ''} ${r.telefono ? '• ' + r.telefono : ''}</small></td>
                <td>${r.localidad || ''}</td>
                <td>${r.pedido_por || ''}</td>
                <td>
                    ${r.bultos_pedidos && r.bultos_pedidos !== r.bultos
                        ? `<b>${r.bultos}</b> <small style="color:#666;">(ped: ${r.bultos_pedidos})</small>`
                        : `${r.bultos || 1}`}
                </td>
                <td>
                    <select onchange="asignarRepartidorRetiro('${r.firebaseID}', this.value)" style="font-size:11px; padding:4px; border-radius:4px; border:1px solid #6b46c1;">
                        <option value="">-- Sin asignar --</option>
                        ${window.repartidoresGlobal.filter(rep => rep.activo !== false && !rep.eliminado).map(rep => `<option value="${rep.nombre}" ${r.asignado_a === rep.nombre ? 'selected' : ''}>${rep.nombre}</option>`).join('')}
                    </select>
                </td>
                <td>
                    ${r.estado === 'realizado'
                        ? `<span style="color:green; font-weight:bold;">✅ Realizado</span>${r.realizadoPor ? `<br><small style="color:#555;">Por: ${r.realizadoPor}</small>` : ''}`
                        : r.estado === 'cancelado'
                            ? `<span style="color:#c53030; font-weight:bold;">❌ Cancelado</span><br><small style="color:#666;">${r.motivoCancelacion || ''}</small>`
                            : '<span style="color:#d97706; font-weight:bold;">⏳ Pendiente</span>'}
                </td>
                <td>
                    ${r.estado === 'pendiente' ? `
                        <button type="button" onclick="generarGuiaDesdeRetiro('${r.num_retiro}')" style="background:#2b6cb0; color:white; border:none; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:11px;">📦 A Guía</button>
                        <button type="button" onclick="marcarRetiroRealizado('${r.firebaseID}')" style="background:#1d6f42; color:white; border:none; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:11px;">✓ Listo</button>
                        <button type="button" onclick="cancelarRetiro('${r.firebaseID}')" style="background:#c53030; color:white; border:none; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:11px;">✕</button>
                    ` : puedePasarAGuia ? `
                        <button type="button" onclick="generarGuiaDesdeRetiro('${r.num_retiro}')" style="background:#2b6cb0; color:white; border:none; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:11px;">📦 A Guía</button>
                        ${r.fechaRealizado ? `<br><small style="color:#666;">Ret: ${r.fechaRealizado}</small>` : ''}
                    ` : `<small>${r.guiaAsociada ? `Guía: <b>${r.guiaAsociada}</b>` : (r.fechaRealizado || r.fechaCancelado || '')}</small>`}
                </td>
            </tr>
        `;
        }).join('')}</tbody>
    </table>`;
};

window.exportarRetirosExcel = () => {
    const lista = window.retirosGlobal.filter(r => puedeVerRetiro(r));
    if (!lista.length) return alert("No hay retiros para exportar.");
    const wb = XLSX.utils.book_new();
    const wsData = [['N° Retiro', 'Fecha', 'Cliente', 'Dirección', 'Teléfono', 'Localidad', 'Pedido Por', 'Bultos', 'Repartidor', 'Estado']];
    lista.forEach(r => wsData.push([r.num_retiro, r.fecha, r.cliente, r.direccion, r.telefono, r.localidad, r.pedido_por, r.bultos, r.asignado_a || '', r.estado]));
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    XLSX.utils.book_append_sheet(wb, ws, "Retiros");
    XLSX.writeFile(wb, `Retiros_${new Date().toISOString().split('T')[0]}.xlsx`);
};
// ============================================
// TAB 3: GESTIÓN DE REPARTIDORES
// ============================================
window.toggleFormRepartidor = (limpiar = true) => {
    const cont = document.getElementById('form-repartidor-container');
    if (!cont) return;
    const abrir = (cont.style.display === 'none' || !cont.style.display);
    cont.style.display = abrir ? 'block' : 'none';
    if (abrir && limpiar) {
        document.getElementById('form-rep-titulo').innerText = 'Nuevo Repartidor';
        document.getElementById('rep_editando_id').value = '';
        ['rep_nombre', 'rep_telefono', 'rep_vehiculo', 'rep_pin'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        const act = document.getElementById('rep_activo');
        if (act) act.value = 'true';
    }
};

window.guardarRepartidor = async () => {
    const nombre = (document.getElementById('rep_nombre')?.value || '').trim().toUpperCase();
    const pin = (document.getElementById('rep_pin')?.value || '').trim();
    if (!nombre) return alert("⚠️ Ingresá el nombre del repartidor.");
    if (!/^\d{4}$/.test(pin)) return alert("⚠️ El PIN debe tener exactamente 4 dígitos numéricos.");

    const editId = document.getElementById('rep_editando_id')?.value || '';
    const idRep = editId || String(Date.now());

    const datos = {
        nombre,
        telefono: (document.getElementById('rep_telefono')?.value || '').trim(),
        vehiculo: (document.getElementById('rep_vehiculo')?.value || '').trim(),
        sucursal: NOMBRE_SUCURSAL,
        pin,
        activo: document.getElementById('rep_activo')?.value === 'true',
        eliminado: false
    };

    try {
        await set(ref(db, `moulin/repartidores/${idRep}`), datos);
        window.toggleFormRepartidor(true);
        alert("✅ Repartidor guardado.");
    } catch (e) {
        console.error("Error al guardar repartidor:", e);
        alert("❌ Error al guardar repartidor.");
    }
};

window.editarRepartidor = (firebaseID) => {
    const r = window.repartidoresGlobal.find(item => item.firebaseID === firebaseID);
    if (!r) return;
    window.toggleFormRepartidor(false);
    document.getElementById('form-rep-titulo').innerText = 'Editar Repartidor';
    document.getElementById('rep_editando_id').value = r.firebaseID;
    document.getElementById('rep_nombre').value = r.nombre || '';
    document.getElementById('rep_telefono').value = r.telefono || '';
    document.getElementById('rep_vehiculo').value = r.vehiculo || '';
    document.getElementById('rep_pin').value = r.pin || '';
    document.getElementById('rep_activo').value = String(r.activo !== false);
};

window.renderRepartidores = () => {
    const cont = document.getElementById('listaRepartidores');
    const stats = document.getElementById('stats-repartidores');
    if (!cont) return;

    const lista = window.repartidoresGlobal.filter(r => !r.eliminado && puedeVerRepartidor(r));
    const activos = lista.filter(r => r.activo !== false).length;

    if (stats) {
        stats.innerHTML = `
            <div class="caja" style="margin:0; text-align:center;"><b>Total</b><br><span style="font-size:20px;">${lista.length}</span></div>
            <div class="caja" style="margin:0; text-align:center;"><b>Activos</b><br><span style="font-size:20px; color:green;">${activos}</span></div>
            <div class="caja" style="margin:0; text-align:center;"><b>Inactivos</b><br><span style="font-size:20px; color:#c53030;">${lista.length - activos}</span></div>
        `;
    }

    if (lista.length === 0) {
        cont.innerHTML = `<p style="color:#666;">No hay repartidores cargados para ${NOMBRE_SUCURSAL}.</p>`;
        return;
    }

    cont.innerHTML = `<table class="tabla-items">
        <thead><tr style="background:#eee;"><th>Nombre</th><th>Teléfono</th><th>Vehículo</th><th>PIN</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${lista.map(r => `
            <tr>
                <td><b>${r.nombre || ''}</b></td>
                <td>${r.telefono || '-'}</td>
                <td>${r.vehiculo || '-'}</td>
                <td><code>${r.pin || '----'}</code></td>
                <td>${r.activo !== false ? '✅ Activo' : '❌ Inactivo'}</td>
                <td><button type="button" onclick="editarRepartidor('${r.firebaseID}')" style="padding:4px 8px; cursor:pointer;">✏️ Editar</button></td>
            </tr>
        `).join('')}</tbody>
    </table>`;
};

// ============================================
// TAB 4: CUENTA CORRIENTE
// ============================================
let clienteExportarActual = null;

function normalizarTextoBusqueda(valor) {
    return String(valor || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function escaparHTML(valor) {
    return String(valor ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escaparJS(valor) {
    return String(valor ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'");
}

window.toggleFormPago = () => {
    const cont = document.getElementById('form-pago-container');
    if (!cont) return;
    const abrir = cont.style.display === 'none' || !cont.style.display;
    cont.style.display = abrir ? 'block' : 'none';
    if (abrir) window.poblarDatalistClientesPago();
};

window.poblarDatalistClientesPago = () => {
    const dl = document.getElementById('listaClientesPago');
    if (!dl || !Array.isArray(window.clientesGlobal)) return;
    dl.innerHTML = window.clientesGlobal
        .map(c => `<option value="${escaparHTML(c.nombre)}"></option>`)
        .join('');
};

window.guardarPago = async () => {
    const inputCliente = document.getElementById('pago_cliente');
    const cliente = (inputCliente?.value || '').trim().toUpperCase();
    const monto = parseFloat(document.getElementById('pago_monto')?.value || 0);
    const tipo = document.getElementById('pago_tipo')?.value || 'efectivo';
    const obs = (document.getElementById('pago_observaciones')?.value || '').trim();

    if (!cliente) return alert('⚠️ Seleccioná o escribí el nombre del cliente.');
    if (!monto || monto <= 0) return alert('⚠️ Ingresá un monto válido mayor a 0.');

    try {
        await push(ref(db, 'moulin/ctacte_pagos'), {
            cliente,
            monto,
            tipo,
            observaciones: obs,
            fecha: new Date().toLocaleDateString('es-AR'),
            timestamp: Date.now(),
            operador: NOMBRE_OP,
            sucursal: NOMBRE_SUCURSAL
        });

        if (inputCliente) inputCliente.value = '';
        document.getElementById('pago_monto').value = '';
        document.getElementById('pago_observaciones').value = '';
        window.toggleFormPago();
        alert('✅ Pago registrado en Cuenta Corriente.');
    } catch (e) {
        console.error('Error al guardar pago:', e);
        alert('❌ Error al registrar el pago.');
    }
};

function calcularMovimientosCliente(clienteObjOrNombre) {
    const esObjeto = typeof clienteObjOrNombre === 'object' && clienteObjOrNombre !== null;
    const nombreCliente = esObjeto ? clienteObjOrNombre.nombre : clienteObjOrNombre;
    const saldoAnterior = esObjeto ? (parseFloat(clienteObjOrNombre.saldoAnterior) || 0) : 0;

    const nom = (nombreCliente || '').trim().toUpperCase();
    const historial = Array.isArray(window.historialGlobal) ? window.historialGlobal : [];
    const pagosGlobal = Array.isArray(window.pagosCtaCteGlobal) ? window.pagosCtaCteGlobal : [];

    const guiasCtaCte = historial.filter(g => {
        if ((g.condicion || '').toUpperCase() !== 'CTA CTE') return false;
        const origen = (g.r_n || '').trim().toUpperCase();
        const destino = (g.d_n || '').trim().toUpperCase();
        const pagoEn = (g.pago_en || '').toUpperCase();

        return (origen === nom && pagoEn.includes('ORIGEN')) ||
               (destino === nom && pagoEn.includes('DESTINO')) ||
               (origen === nom && !pagoEn.includes('DESTINO'));
    });

    const pagos = pagosGlobal.filter(p => (p.cliente || '').trim().toUpperCase() === nom);

    const totalGuias = guiasCtaCte.reduce((acc, g) => acc + (parseFloat(g.total) || 0), 0);
    const totalPagos = pagos.reduce((acc, p) => acc + (parseFloat(p.monto) || 0), 0);
    const saldoActual = saldoAnterior + totalGuias - totalPagos;

    return { guiasCtaCte, pagos, saldoAnterior, totalGuias, totalPagos, saldoActual };
}

function obtenerClientesFiltrados() {
    const clientes = Array.isArray(window.clientesGlobal) ? window.clientesGlobal : [];
    const q = normalizarTextoBusqueda(document.getElementById('buscarClienteCtaCte')?.value || '');
    const soloConSaldo = Boolean(document.getElementById('filtroSoloSaldoCtaCte')?.checked);

    return clientes.filter(c => {
        if (q) {
            const texto = normalizarTextoBusqueda(`${c.nombre || ''} ${c.localidad || ''} ${c.cuit || ''}`);
            if (!texto.includes(q)) return false;
        }
        if (soloConSaldo) {
            const mov = calcularMovimientosCliente(c);
            if (Math.abs(mov.saldoActual) < 0.01) return false;
        }
        return true;
    });
}

window.renderTablaClientes = () => {
    const tbody = document.getElementById('cuerpoTablaClientes');
    if (!tbody) return;

    window.poblarDatalistClientesPago();

    const clientes = Array.isArray(window.clientesGlobal) ? window.clientesGlobal : [];
    if (!clientes.length) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:#666;">Sin clientes registrados.</td></tr>`;
        return;
    }

    const filtrados = obtenerClientesFiltrados();
    if (!filtrados.length) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:#666;">No hay clientes que coincidan con la búsqueda.</td></tr>`;
        return;
    }

    tbody.innerHTML = filtrados.map(c => {
        const mov = calcularMovimientosCliente(c);
        const nombreEsc = escaparJS(c.nombre);
        return `
            <tr>
                <td><b>${escaparHTML(c.nombre)}</b></td>
                <td>${escaparHTML(c.localidad || '-')}</td>
                <td>${escaparHTML(c.ultimoCierre || '-')}</td>
                <td>$${mov.saldoAnterior.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                <td><b>$${mov.saldoActual.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</b></td>
                <td>
                    <button type="button" onclick="verDetalleCliente('${nombreEsc}')" style="padding:4px 8px; cursor:pointer;">📄 Ver</button>
                    <button type="button" onclick="abrirModalExportar('${nombreEsc}')" style="padding:4px 8px; cursor:pointer;">📊 Exportar</button>
                </td>
            </tr>
        `;
    }).join('');
};

window.verDetalleCliente = (nombreCliente) => {
    const clienteObj = (window.clientesGlobal || []).find(
        c => (c.nombre || '').trim().toUpperCase() === (nombreCliente || '').trim().toUpperCase()
    ) || nombreCliente;

    const mov = calcularMovimientosCliente(clienteObj);
    const titulo = document.getElementById('detalle-cliente-titulo');
    const cont = document.getElementById('detalle-cliente-contenido');
    const modal = document.getElementById('modal-detalle-cliente');
    if (!titulo || !cont || !modal) return;

    titulo.innerText = `Cuenta Corriente: ${nombreCliente}`;
    const filasGuias = mov.guiasCtaCte.map(g => `
        <tr>
            <td>${escaparHTML(g.fecha)}</td>
            <td>Guía ${escaparHTML(g.num)}</td>
            <td>${escaparHTML(g.r_l || '-')} → ${escaparHTML(g.d_l || '-')}</td>
            <td>$${Number(g.total || 0).toLocaleString('es-AR')}</td>
        </tr>
    `).join('');

    const filasPagos = mov.pagos.map(p => `
        <tr>
            <td>${escaparHTML(p.fecha)}</td>
            <td>Pago (${escaparHTML(p.tipo)})</td>
            <td>${escaparHTML(p.observaciones || '-')}</td>
            <td style="color:green;">-$${Number(p.monto || 0).toLocaleString('es-AR')}</td>
        </tr>
    `).join('');

    cont.innerHTML = `
        <p>
            <b>Saldo Ant.:</b> $${mov.saldoAnterior.toLocaleString('es-AR')} |
            <b>Total Guías Cta Cte:</b> $${mov.totalGuias.toLocaleString('es-AR')} |
            <b>Total Pagos:</b> $${mov.totalPagos.toLocaleString('es-AR')} |
            <b>Saldo:</b> $${mov.saldoActual.toLocaleString('es-AR')}
        </p>
        <table class="tabla-items">
            <thead><tr style="background:#eee;"><th>Fecha</th><th>Concepto</th><th>Detalle</th><th>Importe</th></tr></thead>
            <tbody>${filasGuias}${filasPagos}</tbody>
        </table>
    `;
    modal.style.display = 'block';
};

window.cerrarModalDetalle = () => {
    const modal = document.getElementById('modal-detalle-cliente');
    if (modal) modal.style.display = 'none';
};

window.abrirModalExportar = (nombreCliente) => {
    clienteExportarActual = nombreCliente;
    const lbl = document.getElementById('exportar-cliente-nombre');
    const modal = document.getElementById('modal-exportar');
    if (lbl) lbl.innerText = `Cliente: ${nombreCliente}`;
    if (modal) modal.style.display = 'block';
};

window.cerrarModalExportar = () => {
    const modal = document.getElementById('modal-exportar');
    if (modal) modal.style.display = 'none';
    clienteExportarActual = null;
};

window.ejecutarExportar = () => {
    if (!clienteExportarActual) return;
    if (typeof XLSX === 'undefined') {
        return alert('⚠️ No se cargó la librería XLSX para exportar a Excel.');
    }

    const clienteObj = (window.clientesGlobal || []).find(
        c => (c.nombre || '').trim().toUpperCase() === (clienteExportarActual || '').trim().toUpperCase()
    ) || clienteExportarActual;

    const mov = calcularMovimientosCliente(clienteObj);
    const wb = XLSX.utils.book_new();
    const wsData = [
        [`Cuenta Corriente: ${clienteExportarActual}`],
        ['Fecha', 'Tipo', 'Referencia', 'Debe ($)', 'Haber ($)'],
        ...(mov.saldoAnterior ? [[clienteObj.ultimoCierre || '-', 'Saldo Anterior', 'Arrastre', mov.saldoAnterior, 0]] : []),
        ...mov.guiasCtaCte.map(g => [g.fecha, 'Guía', g.num, Number(g.total || 0), 0]),
        ...mov.pagos.map(p => [p.fecha, `Pago (${p.tipo})`, p.observaciones || '', 0, Number(p.monto || 0)])
    ];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    XLSX.utils.book_append_sheet(wb, ws, 'CtaCte');
    XLSX.writeFile(wb, `CtaCte_${clienteExportarActual.replace(/\s+/g, '_')}.xlsx`);
    window.cerrarModalExportar();
};
// ============================================
// EXCEL DE GUÍAS
// ============================================
window.descargarExcel = () => {
    if (!window.datosParaExcel || !window.datosParaExcel.length) {
        return alert("No hay datos para exportar.");
    }

    const selectLoc = document.getElementById('f_localidad');
    const localidadNombre = selectLoc ? selectLoc.options[selectLoc.selectedIndex].text : "Todas";

    const wb = XLSX.utils.book_new();
    const wsData = [
        [`Remitos con destino: ${localidadNombre}`],
        [],
        ['Fecha', 'Nº de Guía', 'Localidad Origen', 'Remitente', 'Destinatario', 'Pago', 'Condición', 'Total ($)']
    ];

    window.datosParaExcel.forEach(g => {
        let pagoCorto = g.pago_en || '';
        if (pagoCorto.toUpperCase().includes('ORIGEN')) pagoCorto = 'ORIGEN';
        if (pagoCorto.toUpperCase().includes('DESTINO')) pagoCorto = 'DESTINO';

        wsData.push([
            g.fecha || '',
            g.num || '',
            g.r_l || '',
            g.r_n || '',
            g.d_n || '',
            pagoCorto,
            g.condicion || '',
            Number(g.total || 0)
        ]);
    });

    const ws = XLSX.utils.aoa_to_sheet(wsData);
    ws['!cols'] = [{wch: 11}, {wch: 14}, {wch: 16}, {wch: 22}, {wch: 22}, {wch: 10}, {wch: 11}, {wch: 12}];
    ws['!pageSetup'] = { orientation: 'landscape', paperSize: 9, fitToWidth: 1, fitToHeight: 0 };

    XLSX.utils.book_append_sheet(wb, ws, "Control de Caja");
    XLSX.writeFile(wb, `Control_Caja_${new Date().toISOString().split('T')[0]}.xlsx`);
};
