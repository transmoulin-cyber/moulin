// ============================================
// APP-REPARTIDORES.JS - LIQUIDACIÓN Y COMISIONES
// ============================================
import { getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getDatabase, ref, set, update } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js";

function obtenerDbSegura() {
    if (window.db) return window.db;
    const apps = getApps();
    if (apps.length > 0) {
        return getDatabase(apps[0]);
    }
    if (window.firebaseConfig) {
        const app = initializeApp(window.firebaseConfig);
        return getDatabase(app);
    }
    return null;
}

const db = obtenerDbSegura();

const COMISION_POR_TIPO = {
    externo: 0.30,
    interno: 0.00
};

function obtenerSesionMoulin() {
    try {
        return JSON.parse(sessionStorage.getItem('moulin_sesion') || '{}');
    } catch (_) {
        return {};
    }
}

function parsearFechaISO(fechaStr) {
    if (!fechaStr) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(fechaStr)) return fechaStr;
    const partes = String(fechaStr).split('/');
    if (partes.length === 3) {
        const dia = partes[0].padStart(2, '0');
        const mes = partes[1].padStart(2, '0');
        const anio = partes[2];
        return `${anio}-${mes}-${dia}`;
    }
    return '';
}

function formatearMoneda(valor) {
    return Number(valor || 0).toLocaleString('es-AR', {
        style: 'currency',
        currency: 'ARS',
        minimumFractionDigits: 2
    });
}

function obtenerPorcentajeRepartidor(nombreRep) {
    const lista = Array.isArray(window.repartidoresGlobal) ? window.repartidoresGlobal : [];
    const rep = lista.find(r => (r.nombre || '').trim().toLowerCase() === (nombreRep || '').trim().toLowerCase());
    if (!rep) return COMISION_POR_TIPO.externo;
    const tipo = (rep.tipo || 'externo').toLowerCase();
    return Object.prototype.hasOwnProperty.call(COMISION_POR_TIPO, tipo)
        ? COMISION_POR_TIPO[tipo]
        : COMISION_POR_TIPO.externo;
}

function poblarSelectLiquidacion() {
    const select = document.getElementById('liq_repartidor');
    if (!select) return;

    const valorActual = select.value || 'TODOS';
    const lista = Array.isArray(window.repartidoresGlobal) ? window.repartidoresGlobal : [];
    const activos = lista.filter(r => r && r.activo !== false && !r.eliminado && r.nombre);

    const nombresSet = new Set(activos.map(r => r.nombre.trim()));
    (Array.isArray(window.historialGlobal) ? window.historialGlobal : []).forEach(g => {
        if (g.retirado_por) nombresSet.add(g.retirado_por.trim());
        if (g.entregado_por) nombresSet.add(g.entregado_por.trim());
        if (g.asignado_a) nombresSet.add(g.asignado_a.trim());
    });

    const ordenados = Array.from(nombresSet).sort((a, b) => a.localeCompare(b, 'es-AR'));

    select.innerHTML = `<option value="TODOS">-- Todos los repartidores --</option>` +
        ordenados.map(nombre => `<option value="${nombre}">${nombre}</option>`).join('');

    if (Array.from(select.options).some(opt => opt.value === valorActual)) {
        select.value = valorActual;
    }
}

window.guardarRepartidor = async () => {
    const sesion = obtenerSesionMoulin();
    const editId = (document.getElementById('rep_editando_id')?.value || '').trim();
    const nombre = (document.getElementById('rep_nombre')?.value || '').trim();
    const telefono = (document.getElementById('rep_telefono')?.value || '').trim();
    const vehiculo = (document.getElementById('rep_vehiculo')?.value || '').trim();
    const tipo = (document.getElementById('rep_tipo')?.value || 'externo').toLowerCase();
    const pin = (document.getElementById('rep_pin')?.value || '').trim();
    const activoVal = document.getElementById('rep_activo')?.value;
    const activo = activoVal === 'false' ? false : true;
    const sucursal = document.getElementById('rep_sucursal')?.value || sesion.prefijo || 'RECON';

    if (!nombre) {
        alert('⚠️ Ingresá el nombre del repartidor.');
        return;
    }
    if (pin && !/^\d{4}$/.test(pin)) {
        alert('⚠️ El PIN debe tener 4 dígitos numéricos.');
        return;
    }

    const idFinal = editId || `rep_${Date.now()}`;
    const payload = {
        nombre,
        telefono,
        vehiculo,
        tipo: COMISION_POR_TIPO[tipo] !== undefined ? tipo : 'externo',
        comision_pct: (COMISION_POR_TIPO[tipo] ?? 0.30) * 100,
        pin,
        activo,
        sucursal,
        actualizado_en: Date.now()
    };

    const dbActual = obtenerDbSegura();
    if (!dbActual) {
        alert('⚠️ Firebase todavía no está inicializada en esta pantalla. Revisá que app-main.js exponga window.db.');
        return;
    }

    try {
        if (editId) {
            await update(ref(dbActual, `moulin/repartidores/${idFinal}`), payload);
        } else {
            payload.creado_en = Date.now();
            await set(ref(dbActual, `moulin/repartidores/${idFinal}`), payload);
        }

        alert('✅ Repartidor guardado.');
        if (typeof window.toggleFormRepartidor === 'function') {
            const cont = document.getElementById('form-repartidor-container');
            if (cont && cont.style.display !== 'none') {
                window.toggleFormRepartidor();
            }
        }
        poblarSelectLiquidacion();
        window.renderLiquidacionRepartidores();
    } catch (e) {
        console.error('❌ Error al guardar repartidor:', e);
        alert('❌ No se pudo guardar el repartidor: ' + e.message);
    }
};

window.renderLiquidacionRepartidores = () => {
    poblarSelectLiquidacion();

    const repElegido = document.getElementById('liq_repartidor')?.value || 'TODOS';
    const desdeISO = document.getElementById('liq_desde')?.value || '';
    const hastaISO = document.getElementById('liq_hasta')?.value || '';

    const guias = Array.isArray(window.historialGlobal) ? window.historialGlobal : [];
    const movimientos = [];

    guias.forEach(g => {
        const fechaISO = parsearFechaISO(g.fecha);
        if (desdeISO && fechaISO && fechaISO < desdeISO) return;
        if (hastaISO && fechaISO && fechaISO > hastaISO) return;

        const baseFlete = Number(g.flete || g.total || 0);
        const ruta = `${g.r_n || ''} > ${g.d_n || ''}`;

        const retiroPor = (g.retirado_por || '').trim();
        if (retiroPor) {
            movimientos.push({
                fecha: g.fecha || '-',
                timestamp: g.timestamp || 0,
                num: g.num || '-',
                retiroAsoc: g.retiro_asociado || '-',
                tipoMov: 'IN (Retiro)',
                repartidor: retiroPor,
                ruta,
                bultos: g.bultos ?? g.cantidad_bultos ?? '',
                obs: (g.observaciones || g.obs || '').trim(),
                base: baseFlete
            });
        }

        const entregaPor = (g.entregado_por || g.asignado_a || '').trim();
        if (entregaPor) {
            movimientos.push({
                fecha: g.fecha || '-',
                timestamp: g.timestamp || 0,
                num: g.num || '-',
                retiroAsoc: g.retiro_asociado || '-',
                tipoMov: 'OUT (Entrega)',
                repartidor: entregaPor,
                ruta,
                bultos: g.bultos ?? g.cantidad_bultos ?? '',
                obs: (g.observaciones || g.obs || '').trim(),
                base: baseFlete
            });
        }
    });

// Retiros sin guía vinculada (ej. cuenta corriente) para reflejar IN reales en el cierre
    const retirosConGuia = new Set(
        guias
            .map(g => String(g.retiro_asociado || '').trim().toUpperCase())
            .filter(Boolean)
    );
    const retiros = Array.isArray(window.retirosGlobal)
        ? window.retirosGlobal
        : Object.values(window.retirosGlobal || {});

    retiros.forEach(r => {
        if (!r || typeof r !== 'object') return;
        const estado = String(r.estado || '').toLowerCase();
        if (estado.includes('cancel')) return;

        const idRetiro = String(r.num_retiro || r.id || r.codigo || r.retiro_id || '').trim();
        const claveFirebase = String(r.firebaseID || '').trim();
        if (
            (idRetiro && retirosConGuia.has(idRetiro.toUpperCase())) ||
            (claveFirebase && retirosConGuia.has(claveFirebase.toUpperCase()))
        ) {
            return;
        }

        const fechaISO = parsearFechaISO(r.fecha);
        if (desdeISO && fechaISO && fechaISO < desdeISO) return;
        if (hastaISO && fechaISO && fechaISO > hastaISO) return;

        const repRetiro = String(r.asignado_a || r.repartidor || r.chofer || '').trim();
        if (!repRetiro) return;

        const destino = r.localidad || r.sucursal || r.destino || '';

        movimientos.push({
            fecha: r.fecha || '-',
            timestamp: r.timestamp || 0,
            num: 'SIN GUÍA',
            retiroAsoc: idRetiro || claveFirebase || '-',
            tipoMov: 'IN (Retiro)',
            repartidor: repRetiro,
            ruta: `${r.cliente || r.origen || ''} > ${destino}`,
            bultos: r.bultos_reales ?? r.bultos ?? r.cantidad_bultos ?? '',
            obs: String(r.observaciones || r.obs || r.notas || '').trim(),
            base: Number(r.flete || r.total || 0)
        });
    });
    const filtrados = movimientos
        .filter(m => repElegido === 'TODOS' || m.repartidor.toLowerCase() === repElegido.toLowerCase())
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    let cantIn = 0;
    let cantOut = 0;
    let totalPagar = 0;

    const filasHTML = filtrados.map(m => {
        const esIn = m.tipoMov.startsWith('IN');
        if (esIn) cantIn++;
        else cantOut++;

        const esSinGuia = m.num === 'SIN GUÍA';
        const pct = obtenerPorcentajeRepartidor(m.repartidor);
        const comision = m.base * pct;
        totalPagar += comision;

        const extraDetalle = [
            m.bultos !== '' && m.bultos !== null && m.bultos !== undefined ? `${m.bultos} bulto(s)` : '',
            m.obs ? m.obs : ''
        ].filter(Boolean).join(' · ');

        const badgeGuia = esSinGuia
            ? `<span style="padding:2px 6px; border-radius:4px; font-size:11px; font-weight:bold; background:#fefcbf; color:#975a16;">SIN GUÍA</span>`
            : `<b>${m.num}</b>`;

        return `
            <tr>
                <td>${m.fecha}</td>
                <td>${badgeGuia}</td>
                <td><small>${m.retiroAsoc}</small></td>
                <td>
                    <span style="padding:2px 7px; border-radius:4px; font-size:11px; font-weight:bold; background:${esIn ? '#ebf8ff' : '#faf5ff'}; color:${esIn ? '#2b6cb0' : '#6b46c1'};">
                        ${m.tipoMov}
                    </span>
                </td>
                <td>${m.repartidor}</td>
                <td>
                    <small>${m.ruta}</small>
                    ${extraDetalle ? `<div style="font-size:11px; color:#555; margin-top:2px;">📦 ${extraDetalle}</div>` : ''}
                </td>
                <td>${formatearMoneda(m.base)}</td>
                <td>${Math.round(pct * 100)}%</td>
                <td><b>${formatearMoneda(comision)}</b></td>
            </tr>
        `;
    }).join('');

    const tbody = document.getElementById('listaLiquidacion');
    if (tbody) {
        tbody.innerHTML = filasHTML || `
            <tr>
                <td colspan="9" style="text-align:center; color:#666; padding:16px;">
                    No hay movimientos IN/OUT registrados para el filtro seleccionado.
                </td>
            </tr>
        `;
    }

    const elIn = document.getElementById('liq_cant_in');
    const elOut = document.getElementById('liq_cant_out');
    const elTotal = document.getElementById('liq_total_pagar');

    if (elIn) elIn.textContent = String(cantIn);
    if (elOut) elOut.textContent = String(cantOut);
    if (elTotal) elTotal.textContent = formatearMoneda(totalPagar);
};

// Enganche suave con renderHistorial existente
let ultimoSnapshotHash = '';
function sincronizarLiquidacionSiCambio() {
    const gLen = Array.isArray(window.historialGlobal) ? window.historialGlobal.length : 0;
    const rLen = Array.isArray(window.repartidoresGlobal) ? window.repartidoresGlobal.length : 0;
    const retLen = Array.isArray(window.retirosGlobal)
        ? window.retirosGlobal.length
        : Object.keys(window.retirosGlobal || {}).length;
    const hash = `${gLen}|${rLen}|${retLen}`;
    if (hash !== ultimoSnapshotHash) {
        ultimoSnapshotHash = hash;
        window.renderLiquidacionRepartidores();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const renderOriginal = window.renderHistorial;
    if (typeof renderOriginal === 'function' && !renderOriginal._wrapLiquidacion) {
        const wrapped = (...args) => {
            const res = renderOriginal(...args);
            window.renderLiquidacionRepartidores();
            return res;
        };
        wrapped._wrapLiquidacion = true;
        window.renderHistorial = wrapped;
    }

    poblarSelectLiquidacion();
    window.renderLiquidacionRepartidores();
    setInterval(sincronizarLiquidacionSiCambio, 2000);
});
window.imprimirLiquidacion = () => {
    // Asegura que la tabla y los totales estén al día antes de imprimir
    if (typeof window.renderLiquidacionRepartidores === 'function') {
        window.renderLiquidacionRepartidores();
    }

    const repTexto = document.getElementById('liq_repartidor')?.selectedOptions?.[0]?.textContent || 'Todos';
    const desde = document.getElementById('liq_desde')?.value || '-';
    const hasta = document.getElementById('liq_hasta')?.value || '-';
    const cantIn = document.getElementById('liq_cant_in')?.textContent || '0';
    const cantOut = document.getElementById('liq_cant_out')?.textContent || '0';
    const total = document.getElementById('liq_total_pagar')?.textContent || '$ 0,00';
    const tbodyHTML = document.getElementById('listaLiquidacion')?.innerHTML || '';

    const ventana = window.open('', '_blank', 'width=950,height=700');
    if (!ventana) {
        alert('El navegador bloqueó la ventana de impresión. Habilitá pop-ups para este sitio.');
        return;
    }

    ventana.document.write(`
        <!DOCTYPE html>
        <html lang="es">
        <head>
            <meta charset="UTF-8">
            <title>Liquidación Repartidores - Moulin</title>
            <style>
                body { font-family: Arial, sans-serif; margin: 24px; color: #111; }
                h2 { margin: 0 0 6px; }
                .meta { font-size: 13px; color: #444; margin-bottom: 14px; }
                .resumen { display: flex; gap: 16px; margin-bottom: 16px; }
                .card { border: 1px solid #ccc; padding: 10px 14px; border-radius: 6px; min-width: 150px; }
                table { width: 100%; border-collapse: collapse; font-size: 12px; }
                th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; }
                th { background: #f2f4f7; }
                @media print { body { margin: 10px; } }
            </style>
        </head>
        <body>
            <h2>Liquidación de Repartidores — Transporte Moulin</h2>
            <div class="meta">
                <b>Repartidor:</b> ${repTexto} &nbsp;|&nbsp;
                <b>Desde:</b> ${desde} &nbsp;|&nbsp;
                <b>Hasta:</b> ${hasta}
            </div>
            <div class="resumen">
                <div class="card"><small>IN (Retiros)</small><br><b>${cantIn}</b></div>
                <div class="card"><small>OUT (Entregas)</small><br><b>${cantOut}</b></div>
                <div class="card"><small>Total a Liquidar</small><br><b>${total}</b></div>
            </div>
            <table>
                <thead>
                    <tr>
                        <th>Fecha</th>
                        <th>N° Guía</th>
                        <th>Retiro Asoc.</th>
                        <th>Movimiento</th>
                        <th>Repartidor</th>
                        <th>Cliente / Ruta</th>
                        <th>Flete Base</th>
                        <th>% Com.</th>
                        <th>A Liquidar</th>
                    </tr>
                </thead>
                <tbody>${tbodyHTML}</tbody>
            </table>
        </body>
        </html>
    `);
    ventana.document.close();
    ventana.focus();
    setTimeout(() => {
        ventana.print();
    }, 250);
};

window.exportarLiquidacionExcel = () => {
    if (typeof XLSX === 'undefined') {
        alert('No se cargó la librería XLSX para exportar a Excel.');
        return;
    }

    if (typeof window.renderLiquidacionRepartidores === 'function') {
        window.renderLiquidacionRepartidores();
    }

    const repElegido = document.getElementById('liq_repartidor')?.value || 'TODOS';
    const desdeISO = document.getElementById('liq_desde')?.value || '';
    const hastaISO = document.getElementById('liq_hasta')?.value || '';
    const guias = Array.isArray(window.historialGlobal) ? window.historialGlobal : [];
    const movimientos = [];

    guias.forEach(g => {
        const fechaISO = parsearFechaISO(g.fecha);
        if (desdeISO && fechaISO && fechaISO < desdeISO) return;
        if (hastaISO && fechaISO && fechaISO > hastaISO) return;

        const baseFlete = Number(g.flete || g.total || 0);
        const ruta = `${g.r_n || ''} > ${g.d_n || ''}`;

        const retiroPor = (g.retirado_por || '').trim();
        if (retiroPor) {
            movimientos.push({
                Fecha: g.fecha || '-',
                timestamp: g.timestamp || 0,
                Guia: g.num || '-',
                Retiro_Asoc: g.retiro_asociado || '-',
                Movimiento: 'IN (Retiro)',
                Repartidor: retiroPor,
                Ruta: ruta,
                Bultos: g.bultos ?? g.cantidad_bultos ?? '',
                Observaciones: (g.observaciones || g.obs || '').trim(),
                Flete_Base: baseFlete,
                Pct_Comision: obtenerPorcentajeRepartidor(retiroPor)
            });
        }

        const entregaPor = (g.entregado_por || g.asignado_a || '').trim();
        if (entregaPor) {
            movimientos.push({
                Fecha: g.fecha || '-',
                timestamp: g.timestamp || 0,
                Guia: g.num || '-',
                Retiro_Asoc: g.retiro_asociado || '-',
                Movimiento: 'OUT (Entrega)',
                Repartidor: entregaPor,
                Ruta: ruta,
                Bultos: g.bultos ?? g.cantidad_bultos ?? '',
                Observaciones: (g.observaciones || g.obs || '').trim(),
                Flete_Base: baseFlete,
                Pct_Comision: obtenerPorcentajeRepartidor(entregaPor)
            });
        }
    });

    const retirosConGuia = new Set(
        guias.map(g => String(g.retiro_asociado || '').trim().toUpperCase()).filter(Boolean)
    );
    const retiros = Array.isArray(window.retirosGlobal)
        ? window.retirosGlobal
        : Object.values(window.retirosGlobal || {});

    retiros.forEach(r => {
        if (!r || typeof r !== 'object') return;
        if (String(r.estado || '').toLowerCase().includes('cancel')) return;

        const idRetiro = String(r.num_retiro || r.id || r.codigo || r.retiro_id || '').trim();
        const claveFirebase = String(r.firebaseID || '').trim();
        if (
            (idRetiro && retirosConGuia.has(idRetiro.toUpperCase())) ||
            (claveFirebase && retirosConGuia.has(claveFirebase.toUpperCase()))
        ) {
            return;
        }

        const fechaISO = parsearFechaISO(r.fecha);
        if (desdeISO && fechaISO && fechaISO < desdeISO) return;
        if (hastaISO && fechaISO && fechaISO > hastaISO) return;

        const repRetiro = String(r.asignado_a || r.repartidor || r.chofer || '').trim();
        if (!repRetiro) return;

        const destino = r.localidad || r.sucursal || r.destino || '';
        const pct = obtenerPorcentajeRepartidor(repRetiro);

        movimientos.push({
            Fecha: r.fecha || '-',
            timestamp: r.timestamp || 0,
            Guia: 'SIN GUÍA',
            Retiro_Asoc: idRetiro || claveFirebase || '-',
            Movimiento: 'IN (Retiro)',
            Repartidor: repRetiro,
            Ruta: `${r.cliente || r.origen || ''} > ${destino}`,
            Bultos: r.bultos_reales ?? r.bultos ?? r.cantidad_bultos ?? '',
            Observaciones: String(r.observaciones || r.obs || r.notas || '').trim(),
            Flete_Base: Number(r.flete || r.total || 0),
            Pct_Comision: pct
        });
    });

    const filas = movimientos
        .filter(m => repElegido === 'TODOS' || m.Repartidor.toLowerCase() === repElegido.toLowerCase())
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
        .map(m => ({
            Fecha: m.Fecha,
            'N° Guía': m.Guia,
            'Retiro Asoc.': m.Retiro_Asoc,
            Movimiento: m.Movimiento,
            Repartidor: m.Repartidor,
            'Cliente / Ruta': m.Ruta,
            Bultos: m.Bultos,
            Observaciones: m.Observaciones,
            'Flete Base': m.Flete_Base,
            '% Com.': Math.round(m.Pct_Comision * 100),
            'A Liquidar': Number((m.Flete_Base * m.Pct_Comision).toFixed(2))
        }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(filas);
    XLSX.utils.book_append_sheet(wb, ws, 'Liquidacion');

    const nombreRep = repElegido === 'TODOS' ? 'Todos' : repElegido.replace(/\s+/g, '_');
    const rango = `${desdeISO || 'inicio'}_a_${hastaISO || 'hoy'}`;
    XLSX.writeFile(wb, `Liquidacion_Moulin_${nombreRep}_${rango}.xlsx`);
};
